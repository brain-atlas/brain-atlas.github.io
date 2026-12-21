import assert from 'node:assert/strict';
import test from 'node:test';

import { markdownToViewModel } from '../src/ui/markdown-view-model.js';

test('validated Markdown becomes a frozen semantic plain-data tree', () => {
  const model = markdownToViewModel(`# Relay\n\nThe **LGN** relays *retinal* input.\n\n- First\n- Second\n\n\`V1\``);

  assert.equal(model.type, 'root');
  assert.deepEqual(model.children.map(({ type }) => type), [
    'heading', 'paragraph', 'list', 'paragraph',
  ]);
  assert.deepEqual(model.children[0], {
    type: 'heading',
    depth: 1,
    children: [{ type: 'text', value: 'Relay' }],
  });
  assert.equal(model.children[1].children[1].type, 'strong');
  assert.equal(model.children[1].children[3].type, 'emphasis');
  assert.equal(model.children[2].ordered, false);
  assert.equal(model.children[3].children[0].type, 'inlineCode');
  assert.equal(Object.isFrozen(model), true);
  assert.equal(Object.isFrozen(model.children[1].children), true);
  assert.doesNotThrow(() => JSON.stringify(model));
});

test('safe inline and reference links resolve without emitting HTML strings', () => {
  const model = markdownToViewModel(`Read [Jülich](https://doi.org/10.1126/science.abb4588) and [methods][m].\n\n[m]: https://example.org/method`);
  const paragraph = model.children[0];
  const links = paragraph.children.filter(({ type }) => type === 'link');

  assert.deepEqual(links.map(({ url }) => url), [
    'https://doi.org/10.1126/science.abb4588',
    'https://example.org/method',
  ]);
  assert.equal(JSON.stringify(model).includes('<a'), false);
});

test('external document-level definitions resolve cross-scene reference links', () => {
  const model = markdownToViewModel('See [chiasm review][jeffery].', {
    definitions: { jeffery: { url: 'https://doi.org/10.1152/physrev.2001.81.4.1393', title: 'Jeffery 2001' } },
  });
  const link = model.children[0].children.find(({ type }) => type === 'link');
  assert.equal(link.url, 'https://doi.org/10.1152/physrev.2001.81.4.1393');
  assert.equal(link.title, 'Jeffery 2001');
  assert.throws(() => markdownToViewModel('See [bad][x].', {
    definitions: { x: { url: 'javascript:alert(1)', title: null } },
  }), /unsafe URL/i);
});

test('code remains inert and raw HTML or unsafe URLs are rejected defensively', () => {
  const code = markdownToViewModel('```js\nalert("inert")\n```');
  assert.deepEqual(code.children[0], {
    type: 'code', lang: 'js', value: 'alert("inert")',
  });

  assert.throws(() => markdownToViewModel('<script>alert(1)</script>'), /raw HTML/i);
  assert.throws(() => markdownToViewModel('[run](javascript:alert(1))'), /unsafe URL/i);
  assert.throws(() => markdownToViewModel('[secret](https://user:pass@example.org/)'), /unsafe URL/i);
});

test('blockquote, ordered list, line break, and thematic break retain semantics', () => {
  const model = markdownToViewModel('> A note  \n> continues\n\n1. One\n2. Two\n\n---');
  assert.deepEqual(model.children.map(({ type }) => type), [
    'blockquote', 'list', 'thematicBreak',
  ]);
  assert.equal(model.children[0].children[0].children[1].type, 'break');
  assert.equal(model.children[1].ordered, true);
  assert.equal(model.children[1].start, 1);
});

test('annotateEntityRefs converts valid inline [[entity:...]] tokens before glossary and preserves inert behavior', () => {
  const entityCatalog = {
    entitiesById: {
      'pathway.anterior': { id: 'pathway.anterior', label: 'Anterior pathway', hemisphereMode: 'none' },
      'region.lgn': { id: 'region.lgn', label: 'Lateral geniculate nucleus', hemisphereMode: 'bilateral' },
    },
    inspectablesById: {
      'landmark.optic-chiasm': {
        id: 'landmark.optic-chiasm',
        entity: 'pathway.anterior',
        label: 'Optic chiasm',
        shortLabel: 'Chiasm',
      },
    },
  };
  const markers = [{ id: 'meyers-loop-locus', label: "Meyer's loop" }];
  const glossary = [{ id: 'lgn', term: 'LGN', aliases: [], definition: 'Thalamic visual relay.' }];
  const md = `# [[entity:region.lgn]]

See [[entity:region.lgn:R|Right LGN]], [[entity:landmark.optic-chiasm]], [[entity:meyers-loop-locus]], and [[entity:region.lgn]]. Also LGN and \`[[entity:region.lgn]]\`.

[Link [[entity:region.lgn]]](https://example.org)
`;

  // Without entityCatalog, tokens stay plain text for backwards compatibility
  const unchanged = markdownToViewModel('See [[entity:region.lgn|LGN]].');
  assert.equal(unchanged.children[0].children[0].type, 'text');
  assert.equal(unchanged.children[0].children[0].value, 'See [[entity:region.lgn|LGN]].');

  const seen = new Set();
  const model = markdownToViewModel(md, { entityCatalog, markers, glossary, seen });
  // Heading skipped
  assert.equal(model.children[0].children[0].type, 'text');
  assert.equal(model.children[0].children[0].value, '[[entity:region.lgn]]');

  const paraChildren = model.children[1].children;
  const refs = paraChildren.filter(({ type }) => type === 'entityRef');
  assert.deepEqual(refs, [
    { type: 'entityRef', target: 'region.lgn:R', entityId: 'region.lgn', hemi: 'R', label: 'Right LGN', inspectableId: null },
    { type: 'entityRef', target: 'landmark.optic-chiasm', entityId: 'pathway.anterior', hemi: null, label: 'Chiasm', inspectableId: 'landmark.optic-chiasm' },
    { type: 'entityRef', target: 'meyers-loop-locus', entityId: null, hemi: null, label: "Meyer's loop", inspectableId: null },
    { type: 'entityRef', target: 'region.lgn', entityId: 'region.lgn', hemi: null, label: 'Lateral geniculate nucleus', inspectableId: null },
  ]);
  // Standalone glossary term still annotates outside entityRef
  const gloss = paraChildren.find(({ type }) => type === 'glossaryTerm');
  assert.equal(gloss.id, 'lgn');
  // Inline code skipped
  assert.equal(paraChildren.some((node) => node.type === 'inlineCode' && node.value === '[[entity:region.lgn]]'), true);
  // Link skipped
  const link = model.children[2].children[0];
  assert.equal(link.type, 'link');
  assert.equal(link.children[0].type, 'text');
  // Unknown / non-bilateral hemi tokens left untouched
  const unresolved = markdownToViewModel('Keep [[entity:region.missing]] and [[entity:pathway.anterior:L]].', { entityCatalog, markers });
  assert.equal(unresolved.children[0].children.every(({ type }) => type === 'text'), true);

  // Hemisphere-qualified inspectable resolves its base anatomy card ID
  const hemiInspectable = markdownToViewModel('See [[entity:region.lgn:R|Right LGN]].', {
    entityCatalog: {
      entitiesById: entityCatalog.entitiesById,
      inspectablesById: {
        ...entityCatalog.inspectablesById,
        'region.lgn': { id: 'region.lgn', entity: 'region.lgn', label: 'LGN', shortLabel: 'LGN' },
      },
    },
    markers,
  });
  assert.equal(hemiInspectable.children[0].children[1].inspectableId, 'region.lgn');

  // Bidi override and invisible characters in entity-ref labels stay unparsed text.
  for (const ch of ['\u00ad', '\u061c', '\u200b', '\u2028', '\u2029', '\u202e', '\u2060', '\ufeff']) {
    const bidi = markdownToViewModel(`See [[entity:region.lgn|safe${ch}spoof]].`, { entityCatalog, markers });
    assert.equal(bidi.children[0].children.every(({ type }) => type === 'text'), true);
  }

  // Marker refs resolve when passed in markers (demo prompt parity path).
  const demoMarker = markdownToViewModel('Try [[entity:meyers-loop-locus]].', { entityCatalog, markers });
  assert.equal(demoMarker.children[0].children[1].type, 'entityRef');
  assert.equal(demoMarker.children[0].children[1].label, "Meyer's loop");
});
