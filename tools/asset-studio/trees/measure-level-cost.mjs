// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// D-1267. Run each method in a fresh Node process. Peak RSS includes
// the runtime and temporary allocations. It is not a GPU memory metric.
import assert from 'node:assert/strict';
import {MeshoptSimplifier} from 'meshoptimizer';
import {BufferGeometry, BufferAttribute} from 'three';
import {treeLevel, treeLOD} from '../../../assets/procedural/trees/web/tree.mjs';

const [method, rawSeed = '1253', rawMip = '0'] = process.argv.slice(2);
const seed = Number(rawSeed);
assert(['compact', 'direct'].includes(method), 'Expected compact or direct');
const textureMip = Number(rawMip);
assert(method === 'direct' || textureMip === 0, 'Texture reduction needs direct generation');
const band = {distance: 50, share: .03, minRadius: .015, textureMip};
const wound = [{id: 1, year: 1, kind: 'wound', height: 1.8, turn: .5, width: .16, length: .43}];

function build(species) {
  if (method === 'direct') return treeLevel(species, seed, band, wound, 2);
  const group = treeLOD(species, seed, [band], wound, 2, 'two-triangle').levels[1].object;
  group.removeFromParent();
  group.visible = true;
  const wood = group.getObjectByName('branches'), source = wood.geometry;
  const indices = new Uint32Array(source.index.array);
  const [map, count] = MeshoptSimplifier.compactMesh(indices);
  const output = new BufferGeometry();
  output.setIndex(new BufferAttribute(count > 65535 ? indices : new Uint16Array(indices), 1));
  for (const [name, {array, itemSize}] of Object.entries(source.attributes)) {
    const dst = new array.constructor(count * itemSize);
    for (let i = 0; i < map.length; i++) {
      if (map[i] === 0xffffffff) continue;
      for (let j = 0; j < itemSize; j++) dst[map[i] * itemSize + j] = array[i * itemSize + j];
    }
    output.setAttribute(name, new BufferAttribute(dst, itemSize));
  }
  output.computeBoundingBox();
  wood.geometry = output;
  return group;
}

await MeshoptSimplifier.ready;
globalThis.gc?.();
const start = performance.now();
const scene = ['birch', 'oak', 'fir', 'beech', 'willow'].map(build);
const ms = performance.now() - start, maxRSS = process.resourceUsage().maxRSS;
const buffers = new Set(), textures = new Set();
for (const group of scene) for (const mesh of group.children) {
  const {index, attributes} = mesh.geometry;
  for (const a of [index, ...Object.values(attributes), mesh.instanceMatrix, mesh.instanceColor])
    if (a) buffers.add(a.array.buffer);
  for (const key of ['map', 'roughnessMap', 'normalMap']) {
    const data = mesh.material[key]?.image.data;
    if (data) textures.add(data.buffer);
  }
}
const bytes = [...buffers].reduce((n, buffer) => n + buffer.byteLength, 0);
const textureBytes = [...textures].reduce((n, buffer) => n + buffer.byteLength, 0);
console.log(JSON.stringify({method, seed, textureMip, ms, maxRSS, bytes, textureBytes}));
