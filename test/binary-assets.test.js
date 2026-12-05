import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const readJson = (relativePath) => JSON.parse(
  fs.readFileSync(new URL(relativePath, import.meta.url), 'utf8'),
);

function parseGlbJson(filePath) {
  const buf = fs.readFileSync(filePath);
  assert.ok(buf.byteLength >= 20, `${filePath}: truncated GLB`);
  assert.equal(buf.readUInt32LE(0), 0x46546c67, `${filePath}: invalid glTF magic`);
  assert.equal(buf.readUInt32LE(4), 2, `${filePath}: expected glTF version 2`);
  assert.equal(buf.readUInt32LE(8), buf.byteLength, `${filePath}: header length mismatch`);
  const jsonLen = buf.readUInt32LE(12);
  assert.equal(buf.readUInt32LE(16), 0x4e4f534a, `${filePath}: missing JSON chunk`);
  const binOffset = 20 + jsonLen;
  assert.equal(buf.readUInt32LE(binOffset + 4), 0x004e4942, `${filePath}: missing BIN chunk`);
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
  return { gltf, binLength: buf.readUInt32LE(binOffset) };
}

test('all 314 region meshes are valid indexed GLB files with exact manifest vertex counts', () => {
  const regions = readJson('../public/data/regions.json');
  const julich = readJson('../public/data/julich_regions.json');
  const glbCache = new Map();
  const loadGlb = (rel) => {
    if (!glbCache.has(rel)) {
      glbCache.set(rel, parseGlbJson(new URL(`../public/${rel}`, import.meta.url)));
    }
    return glbCache.get(rel);
  };

  let defaultMeshCount = 0;
  let optionalMeshCount = 0;
  for (const reg of julich.regions) {
    for (const hemi of ['L', 'R']) {
      const meta = reg.meshes[hemi];
      assert.ok(meta.file.endsWith('.glb'), `${reg.id}_${hemi} should be .glb`);
      const { gltf } = loadGlb(meta.file);
      const node = gltf.nodes.find((n) => n.name === meta.node);
      assert.ok(node, `missing node ${meta.node} in ${meta.file}`);
      const prim = gltf.meshes[node.mesh].primitives[0];
      const posAccessor = gltf.accessors[prim.attributes.POSITION];
      const idxAccessor = gltf.accessors[prim.indices];
      assert.equal(posAccessor.count, meta.verts, `vertex count drift for ${meta.node}`);
      assert.equal(idxAccessor.componentType, 5123, `expected uint16 indices for ${meta.node}`);
      if (meta.file === 'data/regions_default.glb') defaultMeshCount++;
      else optionalMeshCount++;
    }
  }

  assert.equal(defaultMeshCount, 90);
  assert.equal(optionalMeshCount, 224);
  assert.equal(regions.regions.length, 45);
  assert.equal(
    fs.readdirSync(new URL('../public/data/regions', import.meta.url)).filter((f) => f.endsWith('.obj')).length,
    0,
  );
});

test('src/main.js no longer imports OBJLoader', () => {
  const mainSource = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.doesNotMatch(mainSource, /OBJLoader/);
});
