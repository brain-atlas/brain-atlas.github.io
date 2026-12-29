/**
 * Pure, atomic in-memory Schema v2 `[DRAFT]` lesson planner & compiler for T3.
 *
 * Imports ONLY `../lesson/fidelity.js`, `../lesson/commands.js`,
 * `../lesson/glossary.json`, `../shared/utils.js`, `./view-commands.js`, and
 * `./explainer.js`. Zero `yaml`, `remark-*`, DOM, storage, Three.js, or
 * `runtime.js` imports.
 */

import { applySceneCommands } from '../lesson/commands.js';
import { deriveFidelityIds } from '../lesson/fidelity.js';
import globalGlossaryTerms from '../lesson/glossary.json' with { type: 'json' };
import { ownGet, sortedUnique } from '../shared/utils.js';
import { AI_DISCLOSURE_LABEL, buildDeterministicSummary } from './explainer.js';
import { createAtlasGrounding, matchEntitiesAndConcepts, resolveViewCommands } from './view-commands.js';

export const AI_DRAFT_BOUNDARY_TITLE = AI_DISCLOSURE_LABEL;
export const MAX_DRAFT_SLIDES = 3;

const AI_DRAFT_BOUNDARY_PROMPT =
  'This draft lesson was generated locally in your browser from Atlas viewer state and unreviewed AI text. Verify anatomical claims, functional labels, and model assumptions against Model & sources and primary literature before teaching or sharing.';
const UNSUPPORTED_RE = /\b(?:unicorns?|dragons?|telepathy|chakras?|souls?|auras?|magic|zodiac|third\s+eye|midi-?chlorians?|flubber|krypton)\b/i;

const stripControlChars = (str, { allowNewlines = false } = {}) => String(str ?? '').replace(allowNewlines ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g : /[\u0000-\u001f\u007f]/g, allowNewlines ? '' : ' ');
const clampCps = (str, maxLen) => { const cps = Array.from(String(str ?? '')); return cps.length <= maxLen ? cps.join('') : `${cps.slice(0, Math.max(0, maxLen - 1)).join('').trimEnd()}…`; };
const PROMPT_STOPWORDS = new Set(['s','a','an','the','and','or','of','to','in','on','for','from','with','about','show','me','please','create','make','build','draft','lesson','explain','describe','compare','trace','teach','overview','view','views','atlas','brain','region','regions','area','areas','pathway','pathways','stream','streams','left','right','both','bilateral','how','what','why','is','are','do','does']);
const normalizeTokens = (s) => String(s ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
function echoesPromptTitle(candidate, userPrompt) {
  const c = normalizeTokens(candidate), p = normalizeTokens(userPrompt), cc = c.replace(/ /g, ''), pc = p.replace(/ /g, '');
  if (!cc || !pc) return false;
  const minLen = /[^\x00-\x7f]/.test(pc) ? 2 : 4;
  if (c === p || (pc.length >= minLen && cc.includes(pc))) return true;
  const pt = p.split(' ').filter((w) => w.length >= 2);
  if (pt.length < 3) return false;
  const cs = new Set(c.split(' ').filter((w) => w.length >= 2));
  return pt.filter((w) => cs.has(w)).length / pt.length >= 0.8;
}
function echoesPromptProse(candidate, userPrompt, grounding, { strictOverlap = false } = {}) {
  const c = normalizeTokens(candidate), p = normalizeTokens(userPrompt), cc = c.replace(/ /g, ''), pc = p.replace(/ /g, '');
  if (!cc || !pc) return false;
  if (c === p || cc === pc) return true;
  const minLen = /[^\x00-\x7f]/.test(pc) ? 2 : 4;
  const isPureAtlas = /^[a-z0-9 ]+$/.test(p) && (() => {
    const g = grounding?.aliasMap ? grounding : null;
    if (!g || matchEntitiesAndConcepts(String(userPrompt ?? '').replace(/[\u2018\u2019\u2032]/g, "'").toLowerCase(), g).entityIds.length === 0) return false;
    const known = new Set(PROMPT_STOPWORDS);
    for (const kw of g.concepts.flatMap((x) => x.keywords)) for (const w of normalizeTokens(kw).split(' ')) known.add(w);
    for (const a of g.aliasMap) for (const w of normalizeTokens(a.phrase).split(' ')) known.add(w);
    return p.split(' ').every((w) => !w || known.has(w));
  })();
  return !isPureAtlas ? (strictOverlap ? echoesPromptTitle(candidate, userPrompt) : (pc.length >= minLen && cc.includes(pc))) : (cc.includes(pc) && cc.length <= pc.length * 1.35);
}
const roundNum = (val, decimals = 2) => { const n = Number(val); if (!Number.isFinite(n)) return 0; const r = Math.round(n * 10 ** decimals) / 10 ** decimals; return Object.is(r, -0) ? 0 : r; };

function clampNum(val, min, max, fallback) {
  const n = Number(val);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
}

function yamlScalar(value) {
  return JSON.stringify(stripControlChars(value).replace(/\s+/g, ' ').trim());
}

function formatVec3(vec, fallback = [210, 75, -195]) {
  const src = Array.isArray(vec) && vec.length === 3 ? vec : fallback;
  return `[${roundNum(src[0], 1)}, ${roundNum(src[1], 1)}, ${roundNum(src[2], 1)}]`;
}

function isAllowedUrl(rawUrl) {
  const token = String(rawUrl ?? '').trim().split(/\s+/)[0]?.replace(/^<|>$/g, '') ?? '';
  if (!token) return false;
  if (token.startsWith('#')) return true;
  try {
    const parsed = new URL(token);
    return parsed.protocol === 'https:' && Boolean(parsed.hostname) && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

/**
 * Fixed-point sanitizer stripping code fences, HTML tags/comments, undeclared
 * images, footnotes, unsafe URIs, `[LO: ...]`, `[[entity:...]]`, horizontal
 * rules, and raw `fidelity.*` tokens while keeping `< 5%` / `> 30%` intact.
 */
export function sanitizeLessonProse(
  text,
  { maxChars = 1800, fallback = 'Draft note generated from the active Atlas view. Verify details in Model & sources.' } = {},
) {
  let out = stripControlChars(text, { allowNewlines: true }).replace(/\r\n/g, '\n');
  let converged = false;
  for (let pass = 0; pass < 12; pass += 1) {
    const prev = out;
    out = out
      .replace(/&#0*91;|&#x0*5b;/gi, '[')
      .replace(/&#0*93;|&#x0*5d;/gi, ']')
      .replace(/(^|\n)[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?\n[ \t]*\2[ \t]*(?=\n|$)/g, '$1')
      .replace(/(^|\n)[ \t]*(?:`{3,}|~{3,})[^\n]*/g, '$1')
      .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<!\[CDATA\[[\s\S]*?\]\]>/gi, ' ')
      .replace(/<!DOCTYPE[^>]*>/gi, ' ')
      .replace(/<\?[\s\S]*?\?>/g, ' ')
      .replace(/<([a-zA-Z][a-zA-Z0-9+.-]*:[^>\s]+)>/g, (_, u) => (isAllowedUrl(u) ? u : ''))
      .replace(/<\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s[^<>]*)?\/?>/g, ' ')
      .replace(/<\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s[^<>]*)?$/gm, ' ')
      .replace(/<[!?]/g, '')
      .replace(/!\[[^\]]*\]\([^)]*\)|!\[[^\]]*\]\[[^\]]*\]|!\[[^\]]*\]/g, ' ')
      .replace(/^[ \t>*-]*\[\^[^\]]+\]:.*$/gm, '')
      .replace(/\[\^[^\]]+\]/g, '')
      .replace(/^[ \t>*-]*\[[^\]]+\]:[ \t]*(?:\n[ \t>*-]*)?\S.*$/gm, '')
      .replace(/\[((?:[^\[\]]|\[[^\]]*\])*)\]\(([^)]*)\)/g, (_, label, url) => (
        isAllowedUrl(url) ? `[${label}](${url.trim().split(/\s+/)[0].replace(/^<|>$/g, '')})` : label
      ))
      .replace(/\[LO:\s*([^\]]*)\]/gi, 'LO: $1')
      .replace(/\b(?:javascript|vbscript):[^\s)]+/gi, '')
      .replace(/\bdata:[a-z0-9.+-]+\/[a-z0-9.+-]+[^\s)]*/gi, '')
      .replace(/\[\[\s*entity\s*:[^|\]]+\|\s*([^\]]+)\s*\]\]/gi, '$1')
      .replace(/\[\[\s*entity\s*:\s*([^\]]+)\s*\]\]/gi, '$1')
      .replace(/\[\[\s*entity\s*:[^\]]*$/gim, '')
      .replace(/\bfidelity\.[a-z0-9-]+\b/gi, 'Model & sources')
      .replace(/\b(?:touches-any|connects-within|connects-between)\b/gi, 'endpoint-filtered')
      .replace(/^[ \t]*(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/gm, '')
      .replace(/(?:`{3,}|~{3,})/g, '');
    if (out === prev) {
      converged = true;
      break;
    }
  }
  if (!converged) return fallback;
  out = out.replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return out ? clampCps(out, maxChars).trim() || fallback : fallback;
}

function serializeSceneYaml({ id, title, caption, snapshot, catalog }) {
  const entitiesById = catalog?.entitiesById ?? null;
  const isValid = (eid) => typeof eid === 'string' && (!entitiesById || Boolean(ownGet(entitiesById, eid)));
  const show = Array.isArray(snapshot?.visibility?.entities)
    ? sortedUnique(snapshot.visibility.entities.filter(isValid))
    : (isValid('layer.cortex') ? ['layer.cortex'] : []);
  const showSet = new Set(show);

  const lines = [
    `id: ${id}`,
    `title: ${yamlScalar(clampCps(title, 120))}`,
    `caption: ${yamlScalar(clampCps(caption, 280))}`,
    'visual: atlas',
    'legend: auto',
    'controls:',
    '  mode: look',
    'layout: dominant',
    'camera:',
    `  position: ${formatVec3(snapshot?.camera?.position)}`,
    `  target: ${formatVec3(snapshot?.camera?.target, [0, 0, 0])}`,
    '  transition: { kind: ease, durationMs: 800 }',
  ];
  if (show.length === 0) lines.push('show: []');
  else {
    lines.push('show:');
    for (const eid of show) lines.push(`  - ${eid}`);
  }

  const gL = snapshot?.hemispheres?.global?.L !== false;
  const gR = snapshot?.hemispheres?.global?.R !== false;
  const overrides = [];
  for (const eid of Object.keys(snapshot?.hemispheres?.entities ?? {}).sort()) {
    if (!isValid(eid)) continue;
    if (entitiesById && ownGet(entitiesById, eid)?.hemisphereMode !== 'bilateral') continue;
    const h = ownGet(snapshot.hemispheres.entities, eid);
    if (h && typeof h.L === 'boolean' && typeof h.R === 'boolean' && (h.L !== gL || h.R !== gR)) {
      overrides.push({ eid, L: h.L, R: h.R });
    }
  }
  lines.push('hemispheres:', `  global: { L: ${gL}, R: ${gR} }`);
  if (overrides.length > 0) {
    lines.push('  entities:');
    for (const o of overrides) lines.push(`    ${o.eid}: { L: ${o.L}, R: ${o.R} }`);
  }

  const ff = snapshot?.fibreFilter;
  if (ff && typeof ff === 'object') {
    const validModes = ['all', 'touches-any', 'connects-within', 'connects-between'];
    const mode = validModes.includes(ff.mode) ? ff.mode : 'all';
    const preset = typeof ff.preset === 'string' && ff.preset ? ff.preset : null;
    const rules = (Array.isArray(ff.rules) ? ff.rules : []).filter((r) => r && validModes.includes(r.mode)).slice(0, 12);
    if (preset || mode !== 'all' || rules.length > 0) {
      lines.push(
        'fibreFilter:',
        `  preset: ${preset ?? 'null'}`,
        `  mode: ${mode}`,
        `  setA: [${(Array.isArray(ff.setA) ? ff.setA : []).join(', ')}]`,
        `  setB: [${(Array.isArray(ff.setB) ? ff.setB : []).join(', ')}]`,
        `  display: ${ff.display === 'highlight' ? 'highlight' : 'isolate'}`,
        `  contextOpacity: ${roundNum(clampNum(ff.contextOpacity, 0, 0.5, 0.14), 3)}`,
      );
      if (ff.combine === 'and' || ff.combine === 'or') lines.push(`  combine: ${ff.combine}`);
      if (rules.length > 0) {
        lines.push('  rules:');
        for (const r of rules) {
          lines.push(`    - target: ${typeof r.target === 'string' && r.target ? r.target : 'null'}`);
          lines.push(`      mode: ${r.mode}`);
          lines.push(`      setA: [${(Array.isArray(r.setA) ? r.setA : []).join(', ')}]`);
          lines.push(`      setB: [${(Array.isArray(r.setB) ? r.setB : []).join(', ')}]`);
        }
      }
    }
  }

  lines.push(
    `cutaway: ${roundNum(clampNum(snapshot?.cutaway?.position, 0, 100, 0), 1)}`,
    `tissueOpacity: ${roundNum(clampNum(snapshot?.material?.tissueOpacity, 0, 1, 0.16), 3)}`,
    'playback:',
    `  playing: ${snapshot?.playback?.playing !== false}`,
    `  speed: ${Math.round(clampNum(snapshot?.playback?.speed, 15, 160, 70))}`,
    `  settled: ${Boolean(snapshot?.playback?.settled)}`,
  );

  const tt = Number(snapshot?.turntable?.speedDegPerSec);
  if (Number.isFinite(tt) && tt !== 0) {
    const clampedTt = roundNum(clampNum(tt, -20, 20, 0), 2);
    if (clampedTt !== 0) lines.push('turntable:', `  speedDegPerSec: ${clampedTt}`);
  }

  const sel = snapshot?.selection;
  const selected = sel && isValid(sel.selected) && showSet.has(sel.selected) ? sel.selected : null;
  const emphasized = sortedUnique((Array.isArray(sel?.emphasized) ? sel.emphasized : []).filter((ref) => {
    const base = typeof ref === 'string' ? ref.split(':')[0] : '';
    return isValid(base) && showSet.has(base);
  }));
  if (selected || emphasized.length > 0) {
    lines.push('selection:', `  selected: ${selected ?? 'null'}`);
    if (emphasized.length > 0) lines.push(`  emphasized: [${emphasized.join(', ')}]`);
    lines.push(`  strength: ${roundNum(clampNum(sel?.strength, 0, 1, 0.65), 2)}`);
  }

  const knownFid = Array.isArray(catalog?.fidelityIds) ? new Set(catalog.fidelityIds) : null;
  const derived = deriveFidelityIds({ snapshot, catalog, validate: false });
  const fids = knownFid ? derived.filter((f) => knownFid.has(f)) : derived;
  const finalFids = fids.length > 0 ? fids : [knownFid?.has('fidelity.cortex') ? 'fidelity.cortex' : (catalog?.fidelityIds?.[0] ?? 'fidelity.cortex')];
  lines.push('fidelity:');
  for (const fid of finalFids) lines.push(`  - ${fid}`);
  return lines.join('\n');
}

function collectMatchingGlossaryIds(proseBlocks) {
  const combined = proseBlocks.join('\n').replace(/[\u2018\u2019\u2032]/g, "'").replace(/\s+/g, ' ');
  if (!combined.trim()) return [];
  const matched = [];
  for (const entry of globalGlossaryTerms) {
    if (!entry?.id) continue;
    const spellings = [entry.term, ...(Array.isArray(entry.aliases) ? entry.aliases : [])].filter((s) => typeof s === 'string' && s.trim());
    const found = spellings.some((spelling) => {
      const norm = spelling.replace(/[\u2018\u2019\u2032]/g, "'");
      const escaped = norm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`(?:^|[^\\p{L}\\p{N}])${escaped}(?:$|[^\\p{L}\\p{N}])`, 'iu').test(combined);
    });
    if (found) matched.push(entry.id);
  }
  return sortedUnique(matched).slice(0, 64);
}

/**
 * Compiles 1..N slides with canonical v5 snapshots into a Schema v2 `status: draft`
 * Markdown document carrying the mandatory AI-generated boundary callout.
 */
export function composeDraftLesson({ slides = [], title = '', catalog = null, grounding = null, userPrompt = '' } = {}) {
  const list = (Array.isArray(slides) ? slides : []).filter((s) => s && s.snapshot).slice(0, MAX_DRAFT_SLIDES);
  if (list.length === 0) throw new TypeError('composeDraftLesson requires at least one slide with a snapshot.');
  const g = grounding?.aliasMap ? grounding : (catalog ? createAtlasGrounding({ catalog }) : null);
  const safeTitle = echoesPromptTitle(title, userPrompt) ? 'Visual System Exploration' : (title || 'Visual System Exploration');
  const lessonTitle = clampCps(sanitizeLessonProse(safeTitle, { maxChars: 120, fallback: 'Visual System Exploration' }).replace(/\n+/g, ' '), 120);
  const summary = clampCps(
    `Draft compiled from ${list.length} Atlas slide${list.length === 1 ? '' : 's'}. Generated locally and unreviewed.`,
    240,
  );
  const preparedSlides = list.map((slide, idx) => {
    const fbTitle = `Exploration view ${idx + 1}`;
    const rawSlideTitle = echoesPromptTitle(slide.title, userPrompt) ? fbTitle : (slide.title || fbTitle);
    const slideTitle = clampCps(sanitizeLessonProse(rawSlideTitle, { maxChars: 100, fallback: fbTitle }).replace(/\n+/g, ' '), 100);
    const rawCaption = echoesPromptProse(slide.caption, userPrompt, g, { strictOverlap: true }) ? slideTitle : (slide.caption || slideTitle);
    const caption = clampCps(sanitizeLessonProse(rawCaption, { maxChars: 240, fallback: slideTitle }).replace(/\n+/g, ' '), 240);
    const rawProse = echoesPromptProse(slide.prose, userPrompt, g) ? buildDeterministicSummary({ snapshot: slide.snapshot, catalog, draftProse: true }) : slide.prose;
    const prose = sanitizeLessonProse(rawProse, { maxChars: 1800 });
    return { slideTitle, caption, snapshot: slide.snapshot, prose };
  });
  const glossaryIds = collectMatchingGlossaryIds(preparedSlides.map((s) => s.prose));
  const chunks = [
    '---',
    'id: ai-draft-exploration',
    `title: ${yamlScalar(lessonTitle)}`,
    'schema: 2',
    'status: draft',
    `summary: ${yamlScalar(summary)}`,
    ...(glossaryIds.length > 0 ? ['glossary:', '  use:', ...glossaryIds.map((gid) => `    - ${gid}`)] : []),
    '---',
    '',
    `# ${lessonTitle}`,
    '',
    summary,
    '',
    '```atlas-callout',
    'kind: boundary',
    `title: ${yamlScalar(AI_DRAFT_BOUNDARY_TITLE)}`,
    'prompt: |',
    `  ${AI_DRAFT_BOUNDARY_PROMPT}`,
    '```',
  ];

  preparedSlides.forEach(({ slideTitle, caption, snapshot, prose }, idx) => {
    chunks.push(
      '',
      '---',
      '',
      '```atlas-scene',
      serializeSceneYaml({ id: `scene-${idx + 1}`, title: slideTitle, caption, snapshot, catalog }),
      '```',
      '',
      `## ${slideTitle}`,
      '',
      prose,
    );
  });

  chunks.push('');
  const slug = lessonTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'ai-draft-lesson';
  return {
    markdown: chunks.join('\n'),
    title: lessonTitle,
    sceneCount: list.length,
    expectedSceneCount: list.length,
    filename: `${slug}.md`,
  };
}

export function buildDraftSlideSnapshot({ baseSnapshot, viewPrompt, catalog, grounding } = {}) {
  if (!baseSnapshot || !catalog) return { snapshot: baseSnapshot, summary: '', matched: false };
  const resolved = resolveViewCommands(viewPrompt, { snapshot: baseSnapshot, catalog, grounding, isGlobalAtlas: false });
  if (!resolved.ok || resolved.commands.length === 0) {
    const g = grounding?.aliasMap ? grounding : createAtlasGrounding({ catalog });
    const hasCatalogTerm = Boolean(viewPrompt && matchEntitiesAndConcepts(String(viewPrompt).toLowerCase(), g).entityIds.length > 0);
    return { snapshot: structuredClone(baseSnapshot), summary: '', matched: Boolean(resolved.ok || hasCatalogTerm) };
  }
  return { snapshot: applySceneCommands(baseSnapshot, resolved.commands, catalog), summary: resolved.summary, matched: true };
}

function extractJsonObject(raw) {
  const clean = String(raw ?? '').replace(/```(?:json)?|```/gi, '').trim();
  const start = clean.indexOf('{');
  const end = clean.lastIndexOf('}');
  return start >= 0 && end > start ? clean.slice(start, end + 1) : null;
}

/**
 * Asks the loaded local LLM for a 1–3 slide JSON outline; falls back cleanly
 * to 1 grounded slide on unsupported requests, invalid JSON, or missing LLM.
 */
export async function planDraftSlides({ llm, userPrompt, catalog, grounding, signal } = {}) {
  const cleanPrompt = stripControlChars(userPrompt).replace(/\s+/g, ' ').trim().slice(0, 320);
  const unsupported = UNSUPPORTED_RE.test(cleanPrompt);
  const fallback = {
    lessonTitle: unsupported ? 'Atlas Coverage Overview' : 'Visual System Exploration',
    unsupported,
    slides: [{
      title: unsupported ? 'Closest Atlas View' : 'Atlas View',
      viewPrompt: unsupported ? '' : cleanPrompt,
      prompt: unsupported
        ? 'Explain honestly that the requested fictional/non-atlas term is absent from Brain Atlas and describe the visible structures.'
        : (cleanPrompt || 'Teach the core visual-neuroscience role of the visible structures in plain language, unpacking specialist terms on first use.'),
    }],
  };
  if (unsupported || !llm || typeof llm.chat !== 'function') return fallback;

  const sys = [
    'Plan a short 1 to 3 slide interactive 3D Brain Atlas neuroscience lesson.',
    'Respond ONLY with JSON: {"lessonTitle": string, "slides": [{"title": string, "caption": string, "viewPrompt": string, "prompt": string}]}.',
    'Prefer 2-3 slides when the topic supports progression: Slide 1 establishes uncluttered baseline or segregated anatomy, middle slide focuses on pathway or mechanism, final slide synthesizes the whole system from a distinct view.',
    'Actionable viewPrompt examples: "Show anterior pathway and LGN", "Focus on V1 and optic radiation from posterior view", "Show ventral stream and face areas from lateral view", "Show dorsal stream", "Show memory regions", "Set cutaway to 40%", "Show whole visual system, cutaway off". Avoid repeating identical views.',
    'caption: short factual neuroscience subtitle (<= 140 chars), never viewer narration or filter syntax.',
    'prompt: focused neuroscience teaching question (function, pathway logic, or clinical relevance), never "describe this view" or raw model caveats (Model & sources owns provenance).',
    'Never invent non-atlas structures; never echo the raw user prompt in lessonTitle, title, or caption.',
  ].join('\n');

  let raw = '';
  try {
    for await (const chunk of llm.chat([{ role: 'system', content: sys }, { role: 'user', content: cleanPrompt || 'Visual system overview' }], { maxTokens: 320, temperature: 0.1, enableThinking: false, signal })) {
      if (signal?.aborted) throw Object.assign(new Error('Slide planning aborted.'), { name: 'AbortError' });
      if (typeof chunk?.delta === 'string') raw += chunk.delta;
    }
  } catch (err) {
    if (signal?.aborted || err?.name === 'AbortError' || err?.code === 'ABORT_ERR') throw err;
    return fallback;
  }

  const jsonText = extractJsonObject(raw);
  if (!jsonText) return fallback;
  try {
    const parsed = JSON.parse(jsonText);
    const g = grounding?.aliasMap ? grounding : (catalog ? createAtlasGrounding({ catalog }) : null);
    const slides = (Array.isArray(parsed?.slides) ? parsed.slides : [])
      .filter((s) => s && typeof s.title === 'string' && s.title.trim() && typeof s.prompt === 'string' && s.prompt.trim())
      .slice(0, MAX_DRAFT_SLIDES)
      .map((s, idx) => ({
        title: echoesPromptTitle(s.title.trim(), cleanPrompt) ? `Atlas View ${idx + 1}` : clampCps(s.title.trim(), 80),
        caption: typeof s.caption === 'string' && s.caption.trim() && !echoesPromptProse(s.caption.trim(), cleanPrompt, g, { strictOverlap: true }) ? clampCps(s.caption.trim(), 180) : '',
        viewPrompt: typeof s.viewPrompt === 'string' ? clampCps(s.viewPrompt.trim(), 160) : '',
        prompt: clampCps(s.prompt.trim(), 260),
      }));
    if (slides.length === 0) return fallback;
    const rawTitle = typeof parsed?.lessonTitle === 'string' ? parsed.lessonTitle.trim() : '';
    const lessonTitle = rawTitle && !echoesPromptTitle(rawTitle, cleanPrompt) ? clampCps(rawTitle, 72) : fallback.lessonTitle;
    return { lessonTitle, unsupported: false, slides };
  } catch {
    return fallback;
  }
}
