import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import {
  ALLOWED_MEDIA_EXTENSIONS,
  MAX_LESSON_RASTER_BYTES,
  MAX_LESSON_SVG_BYTES,
  decodeUtf8Strict,
  isSafeSvgContent,
  matchAttachedAssets,
  validateMediaFile,
} from '../src/ui/lesson-media-safety.js';

function collectSvgFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectSvgFiles(fullPath));
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.svg')) {
      results.push(fullPath);
    }
  }
  return results.sort();
}

test('constants match packaged media limits and allowed extensions', () => {
  assert.equal(MAX_LESSON_SVG_BYTES, 200 * 1024);
  assert.equal(MAX_LESSON_RASTER_BYTES, 750 * 1024);
  assert.deepEqual(ALLOWED_MEDIA_EXTENSIONS, ['.svg', '.png', '.webp', '.jpg', '.jpeg']);
  assert.equal(Object.isFrozen(ALLOWED_MEDIA_EXTENSIONS), true);
});

test('decodeUtf8Strict accepts valid UTF-8 and rejects UTF-16/UTF-32 BOMs, NUL bytes, and invalid UTF-8', () => {
  const validBytes = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>');
  assert.equal(decodeUtf8Strict(validBytes), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  assert.equal(decodeUtf8Strict(validBytes.buffer), '<svg xmlns="http://www.w3.org/2000/svg"/>');

  const withUtf8Bom = new Uint8Array([0xef, 0xbb, 0xbf, ...validBytes]);
  assert.equal(decodeUtf8Strict(withUtf8Bom), '<svg xmlns="http://www.w3.org/2000/svg"/>');

  // UTF-16 BE, UTF-16 LE, UTF-32 BE, UTF-32 LE BOMs
  assert.equal(decodeUtf8Strict(new Uint8Array([0xfe, 0xff, 0x00, 0x3c])), null);
  assert.equal(decodeUtf8Strict(new Uint8Array([0xff, 0xfe, 0x3c, 0x00])), null);
  assert.equal(decodeUtf8Strict(new Uint8Array([0x00, 0x00, 0xfe, 0xff, 0x00, 0x00, 0x00, 0x3c])), null);
  assert.equal(decodeUtf8Strict(new Uint8Array([0xff, 0xfe, 0x00, 0x00, 0x3c, 0x00, 0x00, 0x00])), null);

  // Embedded NUL byte
  assert.equal(decodeUtf8Strict(new Uint8Array([0x3c, 0x73, 0x76, 0x67, 0x00, 0x2f, 0x3e])), null);

  // Invalid UTF-8 continuation bytes
  assert.equal(decodeUtf8Strict(new Uint8Array([0xff, 0x80, 0x80])), null);

  // Non-buffer inputs
  assert.equal(decodeUtf8Strict('not-bytes'), null);
  assert.equal(decodeUtf8Strict(null), null);
});

test('every existing SVG under public/media/lessons passes decodeUtf8Strict and isSafeSvgContent', () => {
  const lessonsDir = fileURLToPath(new URL('../public/media/lessons', import.meta.url));
  const svgFiles = collectSvgFiles(lessonsDir);
  assert.equal(svgFiles.length, 5, 'expected all 5 packaged SVG files under public/media/lessons');
  for (const filePath of svgFiles) {
    const rawBytes = new Uint8Array(readFileSync(filePath));
    const decoded = decodeUtf8Strict(rawBytes);
    assert.equal(typeof decoded, 'string', `expected strict UTF-8 SVG: ${filePath}`);
    assert.equal(isSafeSvgContent(decoded), true, `expected safe SVG: ${filePath}`);
  }
});

test('isSafeSvgContent allows static SVG subset with valid xmlns and local fragment url(#id)', () => {
  assert.equal(isSafeSvgContent('<svg xmlns="http://www.w3.org/2000/svg"><circle r="5"/></svg>'), true);
  assert.equal(isSafeSvgContent("<svg xmlns='http://www.w3.org/2000/svg'><rect width='10' height='10'/></svg>"), true);
  assert.equal(
    isSafeSvgContent('<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg"><defs><marker id="arr-amber"><path d="M0 0 L5 5"/></marker></defs><path d="M0 0 L10 10" marker-end="url(#arr-amber)" style="clip-path: url(#clip-upper-v1)"/></svg>'),
    true,
  );
  assert.equal(
    isSafeSvgContent('<svg xmlns="http://www.w3.org/2000/svg"><text xml:space="preserve" xml:lang="en">V1 &amp; V2 (&gt; 0)</text></svg>'),
    true,
  );
});

test('isSafeSvgContent rejects forbidden markup, DTDs, PIs, entity-encoded URIs, namespace smuggling, and malformed XML', () => {
  assert.equal(isSafeSvgContent(''), false);
  assert.equal(isSafeSvgContent('   \n  '), false);
  assert.equal(isSafeSvgContent(null), false);
  assert.equal(isSafeSvgContent(undefined), false);

  const forbiddenSamples = [
    // Scripts and event handlers
    '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><rect onclick="x()"/></svg>',
    // Forbidden elements
    '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://example.org/a.png"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><image href="http://example.org/a.png"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><image href="local.png"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><use href="#box"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><a href="javascript:alert(1)">x</a></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><a href="#local">x</a></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><animate attributeName="x" from="0" to="10"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><set attributeName="x" to="10"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><style>@import url(//evil.example/a.css);</style></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><div>x</div></foreignObject></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><iframe src="foo"></iframe></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><object data="foo"></object></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><embed src="foo"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><filter><feImage href="#a"/></filter></svg>',
    // XML-encoded data: PNG URI (Challenger P1 bypass)
    '<svg xmlns="http://www.w3.org/2000/svg"><image href="&#x64;ata:image/png;base64,iVBORw0KGgo="/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><rect fill="&#x64;ata:image/png;base64,AA=="/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><rect data-note="&#106;avascript:alert(1)"/></svg>',
    // DTD, ENTITY, CDATA, XML stylesheet PI, second XML declaration
    '<!DOCTYPE svg><svg xmlns="http://www.w3.org/2000/svg"/>',
    '<!DOCTYPE svg [<!ENTITY xxe "test">]><svg xmlns="http://www.w3.org/2000/svg"><text>&xxe;</text></svg>',
    '<?xml-stylesheet type="text/css" href="https://evil.example/a.css"?><svg xmlns="http://www.w3.org/2000/svg"/>',
    '<?xml version="1.0" encoding="UTF-16"?><svg xmlns="http://www.w3.org/2000/svg"/>',
    '<?xml version="1.0"?><?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"/>',
    '<svg xmlns="http://www.w3.org/2000/svg"><![CDATA[text]]></svg>',
    // Protocol-relative //host and external url(...)
    '<svg xmlns="http://www.w3.org/2000/svg"><rect style="fill: url(//evil.example/x.svg#a)"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><rect fill="url(https://evil.example/x.svg#a)"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><rect fill="url(relative.svg#a)"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><rect style="width: expression(alert(1))"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><rect style="fill: u\\72 l(https://evil.example/a)"/></svg>',
    // CSS escapes & comments in non-style presentation attributes (Re-audit Critic P1 bypass)
    '<svg xmlns="http://www.w3.org/2000/svg"><rect mask="u\\72l(\\64 ata\\3a image/png;base64,iVBORw0KGgo=)"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><rect fill="url(/*c*/data:image/png;base64,AAAA)"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><rect filter="url(\\2f\\2f example.org/a.svg)"/></svg>',
    // Tab/LF/CR URL obfuscation & CSS image functions (Re-audit 2 Critic P2 bypass)
    '<svg xmlns="http://www.w3.org/2000/svg"><rect mask="image-set(\'da&#9;ta:image/png;base64,AA==\' 1x)"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><rect mask="-webkit-image-set(\'da&#10;ta:image/png;base64,AA==\' 1x)"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><rect fill="cross-fade(url(#a), url(#b))"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><rect fill="image(\'foo.png\')"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><rect fill="paint(worklet)"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><rect mask="url(da&#9;ta:image/png;base64,AA==)"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><rect mask="image-set(\'x.png\' 1x)"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><rect mask="url(/&#9;/evil.example/a.svg#x)"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><rect data-x="/&#9;/evil.example/a.svg"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><rect fill="element(#a)"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><rect style="mask-image: src(\'x.png\')"/></svg>',
    // Malformed XML comment ending with --->, non-SVG text, multiple roots, unbalanced nesting, unclosed comments
    '<svg xmlns="http://www.w3.org/2000/svg"><!-- bad comment ---></svg>',
    'not an svg at all',
    'prefix <svg xmlns="http://www.w3.org/2000/svg"/>',
    '<svg xmlns="http://www.w3.org/2000/svg"/> trailing',
    '<svg xmlns="http://www.w3.org/2000/svg"/><svg xmlns="http://www.w3.org/2000/svg"/>',
    '<svg xmlns="http://www.w3.org/2000/svg"><g></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><!-- unclosed',
    '<svg xmlns="http://www.w3.org/2000/svg"><circle r="5"/>\u0000</svg>',
    // data-xmlns smuggling, extended xmlns, non-root xmlns, wrong-case xmlns, xmlns:xlink
    '<svg data-xmlns="http://www.w3.org/2000/svg"/>',
    '<svg xmlns="http://www.w3.org/2000/svg/extra"/>',
    '<svg XMLNS="HTTP://WWW.W3.ORG/2000/SVG"/>',
    '<svg xmlns="http://www.w3.org/2000/svg"><g xmlns="http://www.w3.org/2000/svg"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"/>',
    // Duplicate attributes and invalid/unknown entities
    '<svg xmlns="http://www.w3.org/2000/svg"><rect x="1" x="2"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><rect fill="&unknown;"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><rect fill="&#x07;"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><rect fill="&#x110000;"/></svg>',
  ];
  for (const sample of forbiddenSamples) {
    assert.equal(isSafeSvgContent(sample), false, `expected unsafe SVG to be rejected: ${sample}`);
  }
});

test('validateMediaFile enforces extensions, non-empty size, byte limits, and SVG safety', () => {
  assert.deepEqual(
    validateMediaFile({ name: 'diagram.PNG', size: 1024 }),
    { ok: true },
  );
  assert.deepEqual(
    validateMediaFile({
      name: 'diagram.svg',
      size: 128,
      svgText: '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0 L10 10"/></svg>',
    }),
    { ok: true },
  );
  assert.deepEqual(
    validateMediaFile({ name: 'photo.jpeg', size: MAX_LESSON_RASTER_BYTES }),
    { ok: true },
  );
  assert.deepEqual(
    validateMediaFile({
      name: 'max.svg',
      size: MAX_LESSON_SVG_BYTES,
      svgText: '<svg xmlns="http://www.w3.org/2000/svg"/>',
    }),
    { ok: true },
  );

  assert.equal(validateMediaFile({ name: 'notes.txt', size: 10 }).code, 'import.asset.type');
  assert.equal(validateMediaFile({ name: 'anim.gif', size: 10 }).code, 'import.asset.type');
  assert.equal(validateMediaFile({ name: '.svg', size: 10, svgText: '<svg/>' }).code, 'import.asset.type');
  assert.equal(validateMediaFile({ name: 'noext', size: 10 }).code, 'import.asset.type');

  assert.equal(validateMediaFile({ name: 'empty.png', size: 0 }).code, 'import.asset.empty');
  assert.equal(validateMediaFile({ name: 'neg.png', size: -1 }).code, 'import.asset.empty');
  assert.equal(validateMediaFile({ name: 'nan.png', size: Number.NaN }).code, 'import.asset.empty');

  assert.equal(
    validateMediaFile({
      name: 'big.svg',
      size: MAX_LESSON_SVG_BYTES + 1,
      svgText: '<svg xmlns="http://www.w3.org/2000/svg"/>',
    }).code,
    'import.asset.too-large',
  );
  assert.equal(
    validateMediaFile({ name: 'big.webp', size: MAX_LESSON_RASTER_BYTES + 1 }).code,
    'import.asset.too-large',
  );

  assert.equal(
    validateMediaFile({
      name: 'bad.svg',
      size: 64,
      svgText: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    }).code,
    'import.asset.unsafe-svg',
  );
  assert.equal(
    validateMediaFile({ name: 'missing-text.svg', size: 64 }).code,
    'import.asset.unsafe-svg',
  );
});

test('matchAttachedAssets supports exact normalized paths, unique basename fallback, ambiguity, missing, and unused', () => {
  const a = { key: 'a', name: 'fig-a.svg', relativePath: './public/media/lessons/topic-1/fig-a.svg' };
  const b = { key: 'b', name: 'fig-b.png', relativePath: 'media\\lessons\\topic-1\\fig-b.png' };
  const c = { key: 'c', name: 'FIG-C.WEBP' };
  const extra = { key: 'x', name: 'extra.png' };

  const res = matchAttachedAssets(
    [
      'lessons/topic-1/fig-a.svg',
      'lessons/topic-1/fig-b.png',
      'lessons/topic-2/fig-c.webp',
      'lessons/topic-2/missing.png',
    ],
    [a, b, c, extra],
  );

  assert.equal(res.matched.get('lessons/topic-1/fig-a.svg'), a);
  assert.equal(res.matched.get('lessons/topic-1/fig-b.png'), b);
  assert.equal(res.matched.get('lessons/topic-2/fig-c.webp'), c);
  assert.equal(res.matched.size, 3);
  assert.deepEqual(res.ambiguous, []);
  assert.deepEqual(res.missing, ['lessons/topic-2/missing.png']);
  assert.deepEqual(res.unused, [extra]);
});

test('matchAttachedAssets rejects ambiguous duplicate basenames and two declared paths sharing a basename', () => {
  const dup1 = { key: 'd1', name: 'fig.svg', relativePath: 'dir1/fig.svg' };
  const dup2 = { key: 'd2', name: 'fig.svg', relativePath: 'dir2/fig.svg' };
  const dupRes = matchAttachedAssets(['lessons/a/fig.svg'], [dup1, dup2]);
  assert.equal(dupRes.matched.size, 0);
  assert.deepEqual(dupRes.ambiguous, [
    { assetPath: 'lessons/a/fig.svg', candidates: [dup1, dup2] },
  ]);
  assert.deepEqual(dupRes.missing, []);
  assert.deepEqual(dupRes.unused, []);

  const single = { key: 's1', name: 'shared.png' };
  const twoDeclaredRes = matchAttachedAssets(
    ['lessons/a/shared.png', 'lessons/b/shared.png'],
    [single],
  );
  assert.equal(twoDeclaredRes.matched.size, 0);
  assert.deepEqual(twoDeclaredRes.ambiguous, [
    { assetPath: 'lessons/a/shared.png', candidates: [single] },
    { assetPath: 'lessons/b/shared.png', candidates: [single] },
  ]);
  assert.deepEqual(twoDeclaredRes.missing, []);
  assert.deepEqual(twoDeclaredRes.unused, []);

  const exact = { key: 'e1', name: 'shared.png', relativePath: 'lessons/a/shared.png' };
  const other = { key: 'e2', name: 'shared.png' };
  const disambiguated = matchAttachedAssets(
    ['lessons/a/shared.png', 'lessons/b/shared.png'],
    [exact, other],
  );
  assert.equal(disambiguated.matched.get('lessons/a/shared.png'), exact);
  assert.equal(disambiguated.matched.get('lessons/b/shared.png'), other);
  assert.deepEqual(disambiguated.ambiguous, []);
  assert.deepEqual(disambiguated.missing, []);
  assert.deepEqual(disambiguated.unused, []);
});

test('matchAttachedAssets treats declared paths sharing a basename with zero matching files as missing', () => {
  const res = matchAttachedAssets(
    ['lessons/a/none.png', 'lessons/b/none.png'],
    [],
  );
  assert.equal(res.matched.size, 0);
  assert.deepEqual(res.ambiguous, []);
  assert.deepEqual(res.missing, ['lessons/a/none.png', 'lessons/b/none.png']);
  assert.deepEqual(res.unused, []);
});
