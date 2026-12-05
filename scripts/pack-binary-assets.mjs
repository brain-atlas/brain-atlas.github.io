// Deterministic offline packer: converts ASCII region .obj meshes to indexed
// glTF 2.0 binary (.glb) bundles and fibre JSON coordinates to lossless
// little-endian Int16/Uint16 binary (.bin) buffers.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  decodeOrFibres,
  decodeSwmFibres,
  decodeTractFibres,
  reconstructOrJsonPayload,
  reconstructSwmJsonPayload,
  reconstructTractsJsonArray,
} from '../src/fibre-binary.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = path.join(PUBLIC_DIR, 'data');

function digestJson(value) {
  return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function writeFileAtomic(targetPath, data) {
  const tempPath = `${targetPath}.tmp-${process.pid}`;
  try {
    fs.writeFileSync(tempPath, data);
    fs.renameSync(tempPath, targetPath);
  } catch (error) {
    try { fs.unlinkSync(tempPath); } catch {}
    throw error;
  }
}

export function parseObjMesh(text, label) {
  const positions = [];
  const rawIndices = [];
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('v ')) {
      const parts = line.split(/\s+/);
      if (parts.length < 4) throw new Error(`malformed vertex in ${label}: ${line}`);
      const x = Number(parts[1]);
      const y = Number(parts[2]);
      const z = Number(parts[3]);
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
        throw new Error(`non-finite vertex in ${label}: ${line}`);
      }
      positions.push(x, y, z);
    } else if (line.startsWith('f ')) {
      const parts = line.split(/\s+/).slice(1);
      if (parts.length < 3) throw new Error(`malformed face in ${label}: ${line}`);
      const faceVerts = parts.map((token) => {
        const posToken = token.split('/')[0];
        if (!/^[1-9]\d*$/.test(posToken)) {
          throw new Error(`invalid face index in ${label}: ${token}`);
        }
        return Number(posToken);
      });
      for (let i = 1; i + 1 < faceVerts.length; i++) {
        rawIndices.push(faceVerts[0], faceVerts[i], faceVerts[i + 1]);
      }
    }
  }
  const vertexCount = positions.length / 3;
  if (vertexCount === 0 || rawIndices.length === 0) throw new Error(`empty mesh in ${label}`);
  if (vertexCount > 65535) throw new RangeError(`mesh ${label} exceeds uint16 index limit (${vertexCount})`);
  const indices = new Uint16Array(rawIndices.length);
  for (let i = 0; i < rawIndices.length; i++) {
    const idx = rawIndices[i];
    if (idx < 1 || idx > vertexCount) {
      throw new RangeError(`face index ${idx} out of bounds for ${vertexCount} vertices in ${label}`);
    }
    indices[i] = idx - 1;
  }
  return {
    positions: Float32Array.from(positions),
    indices,
    verts: vertexCount,
    faces: indices.length / 3,
  };
}

function buildIndexedGlb(entries) {
  // entries: [{ name, positions: Float32Array, indices: Uint16Array }]
  const chunks = [];
  let byteOffset = 0;
  const bufferViews = [];
  const accessors = [];
  const meshes = [];
  const nodes = [];

  for (const entry of entries) {
    const posBytes = Buffer.from(entry.positions.buffer, entry.positions.byteOffset, entry.positions.byteLength);
    const idxBytes = Buffer.from(entry.indices.buffer, entry.indices.byteOffset, entry.indices.byteLength);

    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < entry.positions.length; i += 3) {
      const x = entry.positions[i];
      const y = entry.positions[i + 1];
      const z = entry.positions[i + 2];
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }

    const posViewIndex = bufferViews.length;
    bufferViews.push({
      buffer: 0,
      byteOffset,
      byteLength: posBytes.byteLength,
      target: 34962, // ARRAY_BUFFER
    });
    chunks.push(posBytes);
    byteOffset += posBytes.byteLength;
    const posPad = (4 - (byteOffset % 4)) % 4;
    if (posPad) { chunks.push(Buffer.alloc(posPad)); byteOffset += posPad; }

    const idxViewIndex = bufferViews.length;
    bufferViews.push({
      buffer: 0,
      byteOffset,
      byteLength: idxBytes.byteLength,
      target: 34963, // ELEMENT_ARRAY_BUFFER
    });
    chunks.push(idxBytes);
    byteOffset += idxBytes.byteLength;
    const idxPad = (4 - (byteOffset % 4)) % 4;
    if (idxPad) { chunks.push(Buffer.alloc(idxPad)); byteOffset += idxPad; }

    const posAccessorIndex = accessors.length;
    accessors.push({
      bufferView: posViewIndex,
      componentType: 5126, // FLOAT
      count: entry.positions.length / 3,
      type: 'VEC3',
      min: [minX, minY, minZ],
      max: [maxX, maxY, maxZ],
    });

    const idxAccessorIndex = accessors.length;
    accessors.push({
      bufferView: idxViewIndex,
      componentType: 5123, // UNSIGNED_SHORT
      count: entry.indices.length,
      type: 'SCALAR',
    });

    const meshIndex = meshes.length;
    meshes.push({
      name: entry.name,
      primitives: [{
        attributes: { POSITION: posAccessorIndex },
        indices: idxAccessorIndex,
        mode: 4, // TRIANGLES
      }],
    });
    nodes.push({ name: entry.name, mesh: meshIndex });
  }

  const binBody = Buffer.concat(chunks);
  const gltf = {
    asset: { version: '2.0', generator: 'brain-atlas-pack' },
    scene: 0,
    scenes: [{ nodes: nodes.map((_, i) => i) }],
    nodes,
    meshes,
    accessors,
    bufferViews,
    buffers: [{ byteLength: binBody.byteLength }],
  };

  let jsonBuf = Buffer.from(JSON.stringify(gltf), 'utf8');
  const jsonPad = (4 - (jsonBuf.byteLength % 4)) % 4;
  if (jsonPad) jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(jsonPad, 0x20)]);

  const totalLength = 12 + 8 + jsonBuf.byteLength + 8 + binBody.byteLength;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0); // "glTF"
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLength, 8);

  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonBuf.byteLength, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4); // "JSON"

  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(binBody.byteLength, 0);
  binHeader.writeUInt32LE(0x004e4942, 4); // "BIN\0"

  return Buffer.concat([header, jsonHeader, jsonBuf, binHeader, binBody]);
}

function encodeScaledInt16(values, scale, label) {
  const buf = Buffer.alloc(values.length * 2);
  const inv = Math.round(1 / scale);
  for (let i = 0; i < values.length; i++) {
    const q = Math.round(values[i] * inv);
    if (q < -32768 || q > 32767) throw new RangeError(`${label}[${i}] out of Int16 range: ${values[i]}`);
    if (Math.abs(q / inv - values[i]) > 1e-6) {
      throw new RangeError(`${label}[${i}] quantization loss: ${values[i]} -> ${q / inv}`);
    }
    buf.writeInt16LE(q, i * 2);
  }
  return buf;
}

function encodeScaledUint16(values, scale, label) {
  const buf = Buffer.alloc(values.length * 2);
  const inv = Math.round(1 / scale);
  for (let i = 0; i < values.length; i++) {
    const q = Math.round(values[i] * inv);
    if (q < 0 || q > 65535) throw new RangeError(`${label}[${i}] out of Uint16 range: ${values[i]}`);
    if (Math.abs(q / inv - values[i]) > 1e-6) {
      throw new RangeError(`${label}[${i}] quantization loss: ${values[i]} -> ${q / inv}`);
    }
    buf.writeUInt16LE(q, i * 2);
  }
  return buf;
}

function packRegions() {
  const regionsPath = path.join(DATA_DIR, 'regions.json');
  const julichPath = path.join(DATA_DIR, 'julich_regions.json');
  const regionsManifest = JSON.parse(fs.readFileSync(regionsPath, 'utf8'));
  const julichManifest = JSON.parse(fs.readFileSync(julichPath, 'utf8'));
  const defaultIds = new Set(regionsManifest.regions.map((r) => r.id));

  const meshFiles = julichManifest.regions.flatMap((reg) =>
    ['L', 'R'].map((hemi) => reg.meshes[hemi]?.file).filter(Boolean),
  );
  if (meshFiles.length > 0 && meshFiles.every((file) => file.endsWith('.glb'))) {
    for (const file of new Set(meshFiles)) {
      const full = path.join(PUBLIC_DIR, file);
      if (!fs.existsSync(full)) throw new Error(`packed region GLB missing: ${file}`);
    }
    console.log(`Regions already packed (${new Set(meshFiles).size} .glb files verified).`);
    return;
  }

  const defaultEntries = [];
  const optionalOutputs = [];
  const objPathsToRemove = [];

  for (const reg of julichManifest.regions) {
    const isDefault = defaultIds.has(reg.id);
    for (const hemi of ['L', 'R']) {
      const meshMeta = reg.meshes[hemi];
      if (!meshMeta) continue;
      const objFullPath = path.join(PUBLIC_DIR, meshMeta.file);
      const parsed = parseObjMesh(fs.readFileSync(objFullPath, 'utf8'), meshMeta.file);
      if (parsed.verts !== meshMeta.verts) {
        throw new Error(`mesh vertex count mismatch for ${meshMeta.file}: expected ${meshMeta.verts}, got ${parsed.verts}`);
      }
      const nodeName = `${reg.id}_${hemi}`;
      objPathsToRemove.push(objFullPath);
      if (isDefault) {
        defaultEntries.push({ name: nodeName, positions: parsed.positions, indices: parsed.indices });
        meshMeta.file = 'data/regions_default.glb';
        meshMeta.node = nodeName;
      } else {
        const glbRel = `data/regions/${nodeName}.glb`;
        const glbBuf = buildIndexedGlb([{ name: nodeName, positions: parsed.positions, indices: parsed.indices }]);
        optionalOutputs.push({ fullPath: path.join(PUBLIC_DIR, glbRel), buf: glbBuf });
        meshMeta.file = glbRel;
        meshMeta.node = nodeName;
      }
    }
  }

  const defaultGlbBuf = buildIndexedGlb(defaultEntries);
  let optionalBytes = 0;
  for (const { fullPath, buf } of optionalOutputs) {
    writeFileAtomic(fullPath, buf);
    optionalBytes += buf.byteLength;
  }
  writeFileAtomic(path.join(DATA_DIR, 'regions_default.glb'), defaultGlbBuf);

  for (const reg of regionsManifest.regions) {
    for (const hemi of ['L', 'R']) {
      if (!reg.meshes[hemi]) continue;
      reg.meshes[hemi].file = 'data/regions_default.glb';
      reg.meshes[hemi].node = `${reg.id}_${hemi}`;
    }
  }

  writeFileAtomic(regionsPath, JSON.stringify(regionsManifest, null, 2) + '\n');
  writeFileAtomic(julichPath, JSON.stringify(julichManifest, null, 2) + '\n');
  for (const objPath of objPathsToRemove) fs.unlinkSync(objPath);

  console.log(
    `Regions packed: regions_default.glb (${defaultEntries.length} meshes, ${(defaultGlbBuf.byteLength / 1e6).toFixed(2)} MB) + `
    + `${objPathsToRemove.length - defaultEntries.length} optional .glb (${(optionalBytes / 1e6).toFixed(2)} MB); `
    + `removed ${objPathsToRemove.length} ASCII .obj files.`,
  );
}

function packFibres() {
  // 1. Optic radiation
  const orPath = path.join(DATA_DIR, 'or_fibres.json');
  const orRaw = JSON.parse(fs.readFileSync(orPath, 'utf8'));
  let orBytes;
  if (orRaw.format === 'int16-ras-mm' && typeof orRaw.binary === 'string') {
    const bin = fs.readFileSync(path.join(PUBLIC_DIR, orRaw.binary));
    decodeOrFibres(orRaw, bin);
    orBytes = bin.byteLength;
  } else {
    const orExpectedDigest = digestJson({ n: orRaw.n, np: orRaw.np, fibres: orRaw.fibres });
    const orScalars = [];
    for (const f of orRaw.fibres) for (const [x, y, z] of f) orScalars.push(x, y, z);
    const orBin = encodeScaledInt16(orScalars, 0.01, 'or_fibres');
    const orManifest = {
      n: orRaw.n,
      np: orRaw.np,
      space: orRaw.space,
      source: orRaw.source,
      format: 'int16-ras-mm',
      scale: 0.01,
      binary: 'data/or_fibres.bin',
    };
    if (digestJson(reconstructOrJsonPayload(orManifest, orBin)) !== orExpectedDigest) {
      throw new Error('OR binary round-trip digest mismatch');
    }
    writeFileAtomic(path.join(DATA_DIR, 'or_fibres.bin'), orBin);
    writeFileAtomic(orPath, JSON.stringify(orManifest, null, 2) + '\n');
    orBytes = orBin.byteLength;
  }

  // 2. Association tracts
  const trPath = path.join(DATA_DIR, 'tracts.json');
  const trRaw = JSON.parse(fs.readFileSync(trPath, 'utf8'));
  let trBytes;
  if (trRaw.format === 'int16-ras-mm' && typeof trRaw.binary === 'string') {
    const bin = fs.readFileSync(path.join(PUBLIC_DIR, trRaw.binary));
    decodeTractFibres(trRaw, bin);
    trBytes = bin.byteLength;
  } else {
    const trExpectedDigest = digestJson(trRaw.tracts);
    const trScalars = [];
    let pointOffset = 0;
    const tractEntries = [];
    for (const tr of trRaw.tracts) {
      const lOffset = pointOffset;
      for (const f of tr.L) for (const [x, y, z] of f) { trScalars.push(x, y, z); }
      pointOffset += tr.L.length * tr.np;
      const rOffset = pointOffset;
      for (const f of tr.R) for (const [x, y, z] of f) { trScalars.push(x, y, z); }
      pointOffset += tr.R.length * tr.np;
      tractEntries.push({
        id: tr.id,
        name: tr.name,
        stream: tr.stream,
        color: tr.color,
        np: tr.np,
        counts: { L: tr.L.length, R: tr.R.length },
        offsets: { L: lOffset, R: rOffset },
      });
    }
    const trBin = encodeScaledInt16(trScalars, 0.1, 'tracts');
    const trManifest = {
      space: trRaw.space,
      source: trRaw.source,
      format: 'int16-ras-mm',
      scale: 0.1,
      binary: 'data/tracts.bin',
      tracts: tractEntries,
    };
    if (digestJson(reconstructTractsJsonArray(trManifest, trBin)) !== trExpectedDigest) {
      throw new Error('tracts binary round-trip digest mismatch');
    }
    writeFileAtomic(path.join(DATA_DIR, 'tracts.bin'), trBin);
    writeFileAtomic(trPath, JSON.stringify(trManifest, null, 2) + '\n');
    trBytes = trBin.byteLength;
  }

  // 3. Short-range contours (SWM)
  const swmPath = path.join(DATA_DIR, 'swm_fibres.json');
  const swmRaw = JSON.parse(fs.readFileSync(swmPath, 'utf8'));
  let swmBytes;
  if (swmRaw.format === 'int16-ras-mm' && typeof swmRaw.binary === 'string') {
    const bin = fs.readFileSync(path.join(PUBLIC_DIR, swmRaw.binary));
    decodeSwmFibres(swmRaw, bin);
    swmBytes = bin.byteLength;
  } else {
    const swmExpectedDigest = digestJson({
      n: swmRaw.n,
      np: swmRaw.np,
      len: swmRaw.len,
      lloc: swmRaw.lloc,
      fibres: swmRaw.fibres,
    });
    const swmScalars = [];
    for (const f of swmRaw.fibres) for (const [x, y, z] of f) swmScalars.push(x, y, z);
    const swmBin = Buffer.concat([
      encodeScaledInt16(swmScalars, 0.1, 'swm.coords'),
      encodeScaledUint16(swmRaw.len, 0.1, 'swm.len'),
      encodeScaledUint16(swmRaw.lloc, 0.1, 'swm.lloc'),
    ]);
    const swmManifest = {
      n: swmRaw.n,
      np: swmRaw.np,
      space: swmRaw.space,
      source: swmRaw.source,
      format: 'int16-ras-mm',
      scale: 0.1,
      metricScale: 0.1,
      binary: 'data/swm_fibres.bin',
    };
    if (digestJson(reconstructSwmJsonPayload(swmManifest, swmBin)) !== swmExpectedDigest) {
      throw new Error('SWM binary round-trip digest mismatch');
    }
    writeFileAtomic(path.join(DATA_DIR, 'swm_fibres.bin'), swmBin);
    writeFileAtomic(swmPath, JSON.stringify(swmManifest, null, 2) + '\n');
    swmBytes = swmBin.byteLength;
  }

  console.log(
    `Fibres verified/packed losslessly: `
    + `or_fibres.bin (${(orBytes / 1e3).toFixed(1)} kB), `
    + `tracts.bin (${(trBytes / 1e3).toFixed(1)} kB), `
    + `swm_fibres.bin (${(swmBytes / 1e3).toFixed(1)} kB).`,
  );
}

const invokedPath = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : '';
if (import.meta.url === invokedPath) {
  packRegions();
  packFibres();
}
