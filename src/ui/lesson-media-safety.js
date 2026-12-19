export const MAX_LESSON_SVG_BYTES = 200 * 1024;
export const MAX_LESSON_RASTER_BYTES = 750 * 1024;
export const ALLOWED_MEDIA_EXTENSIONS = Object.freeze([
  '.svg',
  '.png',
  '.webp',
  '.jpg',
  '.jpeg',
]);

const SVG_XMLNS_URI = 'http://www.w3.org/2000/svg';
const MAX_SVG_NESTING_DEPTH = 128;

const ALLOWED_SVG_TAGS = new Set([
  'svg',
  'g',
  'defs',
  'title',
  'desc',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'path',
  'text',
  'tspan',
  'marker',
  'clipPath',
  'mask',
  'linearGradient',
  'radialGradient',
  'stop',
  'pattern',
  'filter',
  'feGaussianBlur',
  'feOffset',
  'feDropShadow',
  'feMerge',
  'feMergeNode',
  'feBlend',
  'feColorMatrix',
  'feComposite',
  'feFlood',
  'symbol',
]);

const ALLOWED_NAMESPACED_ATTRS = new Set(['xml:space', 'xml:lang']);
const NAMED_XML_ENTITIES = Object.freeze({
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
});

const XML_DECL_RE = /^<\?xml(?:\s+version\s*=\s*(?:"1\.[01]"|'1\.[01]'))(?:\s+encoding\s*=\s*(?:"utf-8"|'utf-8'))?(?:\s+standalone\s*=\s*(?:"(?:yes|no)"|'(?:yes|no)'))?\s*\?>/i;
const XML_NAME_RE = /^[A-Za-z_][A-Za-z0-9_.:-]*/;
const SAFE_URL_FRAGMENT_ID_RE = /^#[A-Za-z_][A-Za-z0-9_.:-]*$/;
const FORBIDDEN_ATTR_VALUE_RE = /(?:https?:|javascript:|data:|vbscript:|file:|blob:|\/\/|@import|(?:expression|image-set|-webkit-image-set|cross-fade|image|element|paint|src)\s*\()/i;
const URL_CALL_START_RE = /url\s*\(/gi;
const URL_CALL_FULL_RE = /url\s*\(([^)]*)\)/gi;
const INVALID_CONTROL_CHAR_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

function isXmlWhitespace(ch) {
  return ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n';
}

function isAllowedXmlCodePoint(cp) {
  if (!Number.isInteger(cp)) return false;
  if (cp === 0x09 || cp === 0x0a || cp === 0x0d) return true;
  if (cp < 0x20 || cp === 0x7f) return false;
  if (cp >= 0xd800 && cp <= 0xdfff) return false;
  if (cp === 0xfffe || cp === 0xffff) return false;
  return cp <= 0x10ffff;
}

function decodeXmlEntities(raw) {
  if (INVALID_CONTROL_CHAR_RE.test(raw)) return null;
  if (!raw.includes('&')) return raw;
  let out = '';
  let pos = 0;
  while (pos < raw.length) {
    const amp = raw.indexOf('&', pos);
    if (amp === -1) {
      out += raw.slice(pos);
      break;
    }
    out += raw.slice(pos, amp);
    const semi = raw.indexOf(';', amp + 1);
    if (semi === -1) return null;
    const token = raw.slice(amp + 1, semi);
    if (!token) return null;
    if (token[0] === '#') {
      let cp;
      if (token[1] === 'x') {
        const hex = token.slice(2);
        if (!/^[0-9a-fA-F]+$/.test(hex) || hex.length > 7) return null;
        cp = Number.parseInt(hex, 16);
      } else {
        const dec = token.slice(1);
        if (!/^[0-9]+$/.test(dec) || dec.length > 8) return null;
        cp = Number.parseInt(dec, 10);
      }
      if (!isAllowedXmlCodePoint(cp)) return null;
      out += String.fromCodePoint(cp);
    } else if (Object.hasOwn(NAMED_XML_ENTITIES, token)) {
      out += NAMED_XML_ENTITIES[token];
    } else {
      return null;
    }
    pos = semi + 1;
  }
  return out;
}

function hasOnlySafeLocalUrlRefs(value) {
  URL_CALL_START_RE.lastIndex = 0;
  let startCount = 0;
  while (URL_CALL_START_RE.exec(value) !== null) startCount++;
  if (startCount === 0) return true;

  URL_CALL_FULL_RE.lastIndex = 0;
  let fullCount = 0;
  let match;
  while ((match = URL_CALL_FULL_RE.exec(value)) !== null) {
    fullCount++;
    let inner = match[1].trim();
    if (
      (inner.startsWith('"') && inner.endsWith('"') && inner.length >= 2)
      || (inner.startsWith("'") && inner.endsWith("'") && inner.length >= 2)
    ) {
      inner = inner.slice(1, -1);
    }
    if (!SAFE_URL_FRAGMENT_ID_RE.test(inner)) return false;
  }
  return fullCount === startCount;
}

function isValidSvgAttribute(tagName, attrName, rawVal) {
  const attrLower = attrName.toLowerCase();
  if (attrLower.startsWith('on')) return false;
  if (attrLower === 'href' || attrLower === 'src' || attrLower === 'xlink:href' || attrLower === 'xmlns:xlink') {
    return false;
  }

  const decoded = decodeXmlEntities(rawVal);
  if (decoded === null) return false;

  if (attrLower === 'xmlns') {
    return attrName === 'xmlns' && tagName === 'svg' && decoded === SVG_XMLNS_URI;
  }
  if (attrLower.startsWith('xmlns:')) return false;
  if (attrName.includes(':')) {
    if (!ALLOWED_NAMESPACED_ATTRS.has(attrName)) return false;
  }

  if (decoded.includes('\\') || decoded.includes('/*')) return false;

  const compact = decoded.replace(/[\t\n\r]/g, '');
  if (FORBIDDEN_ATTR_VALUE_RE.test(compact)) return false;
  if (!hasOnlySafeLocalUrlRefs(compact)) return false;
  return true;
}

export function decodeUtf8Strict(bytes) {
  let u8;
  if (bytes instanceof Uint8Array) {
    u8 = bytes;
  } else if (bytes instanceof ArrayBuffer) {
    u8 = new Uint8Array(bytes);
  } else {
    return null;
  }

  if (u8.byteLength >= 4) {
    if (
      (u8[0] === 0x00 && u8[1] === 0x00 && u8[2] === 0xfe && u8[3] === 0xff)
      || (u8[0] === 0xff && u8[1] === 0xfe && u8[2] === 0x00 && u8[3] === 0x00)
    ) {
      return null;
    }
  }
  if (u8.byteLength >= 2) {
    if ((u8[0] === 0xfe && u8[1] === 0xff) || (u8[0] === 0xff && u8[1] === 0xfe)) {
      return null;
    }
  }
  for (let i = 0; i < u8.byteLength; i++) {
    if (u8[i] === 0x00) return null;
  }

  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(u8);
  } catch {
    return null;
  }
}

function getLowerExtension(name) {
  if (typeof name !== 'string') return '';
  const trimmed = name.trim();
  const slash = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
  const dot = trimmed.lastIndexOf('.');
  if (dot <= slash + 1 || dot === trimmed.length - 1) return '';
  return trimmed.slice(dot).toLowerCase();
}

function normalizeAssetPath(rawPath) {
  if (typeof rawPath !== 'string') return '';
  let value = rawPath.trim().replaceAll('\\', '/');
  while (value.startsWith('./') || value.startsWith('/')) {
    value = value.startsWith('./') ? value.slice(2) : value.slice(1);
  }
  if (value.startsWith('public/media/')) {
    value = value.slice('public/media/'.length);
  } else if (value.startsWith('media/')) {
    value = value.slice('media/'.length);
  }
  while (value.startsWith('./') || value.startsWith('/')) {
    value = value.startsWith('./') ? value.slice(2) : value.slice(1);
  }
  return value;
}

function getLowerBasename(rawPath) {
  if (typeof rawPath !== 'string') return '';
  const normalized = rawPath.trim().replaceAll('\\', '/');
  const slash = normalized.lastIndexOf('/');
  return (slash === -1 ? normalized : normalized.slice(slash + 1)).toLowerCase();
}

export function isSafeSvgContent(svgText) {
  if (typeof svgText !== 'string') return false;
  let src = svgText;
  if (src.startsWith('\uFEFF')) src = src.slice(1);
  if (src.trim() === '' || INVALID_CONTROL_CHAR_RE.test(src)) return false;

  let pos = 0;
  const len = src.length;

  // Optional single leading XML declaration (UTF-8 only; rejects <?xml-stylesheet ...?>)
  if (src.startsWith('<?', pos)) {
    const declMatch = XML_DECL_RE.exec(src);
    if (!declMatch || !src.startsWith('<?xml')) return false;
    pos = declMatch[0].length;
  }

  const stack = [];
  let seenRoot = false;

  while (pos < len) {
    if (src[pos] !== '<') {
      const nextLt = src.indexOf('<', pos);
      const textEnd = nextLt === -1 ? len : nextLt;
      const text = src.slice(pos, textEnd);
      if (text.includes(']]>')) return false;
      if (stack.length === 0) {
        for (let i = 0; i < text.length; i++) {
          if (!isXmlWhitespace(text[i])) return false;
        }
      } else if (decodeXmlEntities(text) === null) {
        return false;
      }
      pos = textEnd;
      continue;
    }

    if (src.startsWith('<!--', pos)) {
      const commentEnd = src.indexOf('-->', pos + 4);
      if (commentEnd === -1) return false;
      const body = src.slice(pos + 4, commentEnd);
      if (body.includes('--') || body.endsWith('-')) return false;
      pos = commentEnd + 3;
      continue;
    }

    if (src.startsWith('<!', pos) || src.startsWith('<?', pos)) {
      return false;
    }

    if (src.startsWith('</', pos)) {
      pos += 2;
      const nameMatch = XML_NAME_RE.exec(src.slice(pos));
      if (!nameMatch) return false;
      const tagName = nameMatch[0];
      pos += tagName.length;
      while (pos < len && isXmlWhitespace(src[pos])) pos++;
      if (pos >= len || src[pos] !== '>') return false;
      if (stack.length === 0 || stack[stack.length - 1] !== tagName) return false;
      stack.pop();
      pos += 1;
      continue;
    }

    // Start tag or self-closing tag
    if (seenRoot && stack.length === 0) return false;
    pos += 1;
    const tagMatch = XML_NAME_RE.exec(src.slice(pos));
    if (!tagMatch) return false;
    const tagName = tagMatch[0];
    if (!seenRoot) {
      if (tagName !== 'svg') return false;
      seenRoot = true;
    }
    if (!ALLOWED_SVG_TAGS.has(tagName)) return false;
    pos += tagName.length;

    const seenAttrs = new Set();
    let selfClosing = false;
    while (true) {
      let hadWs = false;
      while (pos < len && isXmlWhitespace(src[pos])) {
        hadWs = true;
        pos++;
      }
      if (pos >= len) return false;
      if (src[pos] === '>') {
        pos += 1;
        break;
      }
      if (src[pos] === '/' && src[pos + 1] === '>') {
        selfClosing = true;
        pos += 2;
        break;
      }
      if (!hadWs) return false;

      const attrMatch = XML_NAME_RE.exec(src.slice(pos));
      if (!attrMatch) return false;
      const attrName = attrMatch[0];
      const attrLower = attrName.toLowerCase();
      if (seenAttrs.has(attrLower)) return false;
      seenAttrs.add(attrLower);
      pos += attrName.length;

      while (pos < len && isXmlWhitespace(src[pos])) pos++;
      if (pos >= len || src[pos] !== '=') return false;
      pos += 1;
      while (pos < len && isXmlWhitespace(src[pos])) pos++;
      if (pos >= len) return false;

      const quote = src[pos];
      if (quote !== '"' && quote !== "'") return false;
      pos += 1;
      const valStart = pos;
      while (pos < len && src[pos] !== quote) {
        if (src[pos] === '<') return false;
        pos++;
      }
      if (pos >= len) return false;
      const rawVal = src.slice(valStart, pos);
      pos += 1;

      if (!isValidSvgAttribute(tagName, attrName, rawVal)) return false;
    }

    if (!selfClosing) {
      if (stack.length >= MAX_SVG_NESTING_DEPTH) return false;
      stack.push(tagName);
    }
  }

  return seenRoot && stack.length === 0;
}

export function validateMediaFile({ name, size, svgText } = {}) {
  const label = typeof name === 'string' && name.trim() ? name.trim() : '(unnamed)';
  const ext = getLowerExtension(name);
  if (!ALLOWED_MEDIA_EXTENSIONS.includes(ext)) {
    return {
      ok: false,
      code: 'import.asset.type',
      message: `Unsupported image type for "${label}". Allowed extensions: ${ALLOWED_MEDIA_EXTENSIONS.join(', ')}.`,
    };
  }
  if (!Number.isFinite(size) || size <= 0) {
    return {
      ok: false,
      code: 'import.asset.empty',
      message: `Image file "${label}" must be non-empty.`,
    };
  }
  const maxBytes = ext === '.svg' ? MAX_LESSON_SVG_BYTES : MAX_LESSON_RASTER_BYTES;
  if (size > maxBytes) {
    return {
      ok: false,
      code: 'import.asset.too-large',
      message: `Image file "${label}" exceeds the ${maxBytes / 1024} KiB limit (${size} > ${maxBytes} bytes).`,
    };
  }
  if (ext === '.svg' && !isSafeSvgContent(svgText)) {
    return {
      ok: false,
      code: 'import.asset.unsafe-svg',
      message: `SVG image "${label}" contains forbidden scripts, event handlers, embedded elements, or external/data URIs (or is empty).`,
    };
  }
  return { ok: true };
}

export function matchAttachedAssets(declaredAssetPaths, attachedEntries) {
  const declared = [...new Set(declaredAssetPaths)];
  const entries = [...attachedEntries];

  const matched = new Map();
  const ambiguous = [];
  const missing = [];
  const consumedDeclared = new Set();
  const consumedEntries = new Set();

  const entriesByExactPath = new Map();
  for (const entry of entries) {
    const exact = normalizeAssetPath(entry.relativePath || entry.name);
    if (!exact) continue;
    let list = entriesByExactPath.get(exact);
    if (!list) {
      list = [];
      entriesByExactPath.set(exact, list);
    }
    list.push(entry);
  }

  for (const assetPath of declared) {
    const exact = normalizeAssetPath(assetPath);
    const candidates = entriesByExactPath.get(exact);
    if (!candidates || candidates.length === 0) continue;
    if (candidates.length === 1) {
      const [candidate] = candidates;
      matched.set(assetPath, candidate);
      consumedDeclared.add(assetPath);
      consumedEntries.add(candidate);
    } else {
      ambiguous.push({ assetPath, candidates: [...candidates] });
      consumedDeclared.add(assetPath);
      for (const candidate of candidates) consumedEntries.add(candidate);
    }
  }

  const remainingDeclared = declared.filter((assetPath) => !consumedDeclared.has(assetPath));
  const remainingEntries = entries.filter((entry) => !consumedEntries.has(entry));

  const declaredCountByBase = new Map();
  for (const assetPath of remainingDeclared) {
    const base = getLowerBasename(assetPath);
    declaredCountByBase.set(base, (declaredCountByBase.get(base) ?? 0) + 1);
  }

  const entriesByBase = new Map();
  for (const entry of remainingEntries) {
    const base = getLowerBasename(entry.name || entry.relativePath);
    if (!base) continue;
    let list = entriesByBase.get(base);
    if (!list) {
      list = [];
      entriesByBase.set(base, list);
    }
    list.push(entry);
  }

  for (const assetPath of remainingDeclared) {
    const base = getLowerBasename(assetPath);
    const candidates = entriesByBase.get(base) ?? [];
    if (candidates.length === 0) {
      missing.push(assetPath);
      continue;
    }
    const declaredCount = declaredCountByBase.get(base) ?? 0;
    if (candidates.length === 1 && declaredCount === 1) {
      const [candidate] = candidates;
      matched.set(assetPath, candidate);
      consumedEntries.add(candidate);
    } else {
      ambiguous.push({ assetPath, candidates: [...candidates] });
      for (const candidate of candidates) consumedEntries.add(candidate);
    }
  }

  const unused = entries.filter((entry) => !consumedEntries.has(entry));
  return { matched, ambiguous, missing, unused };
}
