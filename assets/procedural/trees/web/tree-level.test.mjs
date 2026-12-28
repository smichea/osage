// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import test from 'node:test';
import {MeshoptSimplifier} from 'meshoptimizer';
import {arborLevel} from '../../../../crates/osage-procedural/web/arbor.mjs';
import {skeleton, stemBounds} from './habit.mjs';
import {distantLeaf, leaf} from './leaves.mjs';
import {treeLevel, treeLOD} from './tree.mjs';

const seed = 1253;
const bands = [{distance: 20, share: .15, minRadius: .01}, {distance: 50, share: .03, minRadius: .015}];
const wound = [{id: 1, year: 1, kind: 'wound', height: 1.8, turn: .5, width: .16, length: .43}];

// Canonicalise both sweeps by first index use. Keep the two vertices of a
// bark seam distinct even where their positions and normals coincide.
function compact(geometry) {
  const indices = new Uint32Array(geometry.index.array);
  const [map, count] = MeshoptSimplifier.compactMesh(indices);
  const streams = {};
  for (const [name, {array, itemSize}] of Object.entries(geometry.attributes)) {
    const dst = new array.constructor(count * itemSize);
    for (let i = 0; i < map.length; i++) {
      if (map[i] === 0xffffffff) continue;
      for (let j = 0; j < itemSize; j++) dst[map[i] * itemSize + j] = array[i * itemSize + j];
    }
    streams[name] = dst;
  }
  return {indices, count, streams};
}

// Count entire backing allocations once, including storage outside a view.
const bytes = buffers => [...buffers].reduce((sum, buffer) => sum + buffer.byteLength, 0);

function resident(group) {
  const geometry = new Set(), textures = new Set(), indexBits = {};
  let triangles = 0;
  for (const mesh of group.children) {
    const {index, attributes} = mesh.geometry;
    indexBits[mesh.name] = 8 * index.array.BYTES_PER_ELEMENT;
    triangles += index.count / 3 * (mesh.isInstancedMesh ? mesh.count : 1);
    for (const a of [index, ...Object.values(attributes), mesh.instanceMatrix, mesh.instanceColor])
      if (a) geometry.add(a.array.buffer);
    for (const map of ['map', 'normalMap', 'roughnessMap']) {
      const texture = mesh.material[map];
      if (texture) textures.add(texture.image.data.buffer);
    }
  }
  return {geometryBytes: bytes(geometry), textureBytes: bytes(textures), triangles, indexBits};
}

function checkLevel(source, direct) {
  assert(direct.isGroup && direct.visible && direct.parent === null);
  assert.equal(direct.children.length, 3);
  assert.deepEqual(direct.userData, source.userData);
  // r187 sorts the opaque draws by material id. Blade insertions
  // can be tied in depth with the underlying wood.
  const [stem, wood, crown] = direct.children;
  const {height, reach} = stemBounds(direct.userData.species, direct.userData.seed);
  const positions = stem.geometry.attributes.position;
  for (let i = 0; i < positions.count; i++) {
    assert(Math.hypot(positions.getX(i), positions.getZ(i)) <= reach);
    assert(positions.getY(i) >= 0 && positions.getY(i) <= Math.fround(height));
  }
  assert(stem.material.id < wood.material.id && wood.material.id < crown.material.id);
  let compactBytes = 0;
  for (const name of ['trunk', 'branches', 'foliage']) {
    const a = source.getObjectByName(name), b = direct.getObjectByName(name);
    assert(b.visible && b.isMesh);
    assert.deepEqual(b.matrix.elements, a.matrix.elements);
    const reference = compact(a.geometry);
    assert.deepEqual(compact(b.geometry), reference, name + ' ordered triangles and attributes');
    for (const attr of Object.values(b.geometry.attributes))
      assert.equal(attr.count, reference.count, name + ' has unused vertices');
    compactBytes += reference.indices.length * (reference.count > 65535 ? 4 : 2);
    for (const stream of Object.values(reference.streams)) compactBytes += stream.byteLength;
    if (name === 'foliage') {
      assert(b.isInstancedMesh);
      assert.equal(b.count, a.count);
      for (const key of ['instanceMatrix', 'instanceColor']) {
        assert.deepEqual(b[key].array, a[key].array, key);
        compactBytes += a[key].array.byteLength;
      }
    } else {
      for (const key of ['map', 'normalMap', 'roughnessMap']) {
        assert.deepEqual(b.material[key].image, a.material[key].image, name + ' ' + key);
        assert.equal(b.material[key].colorSpace, a.material[key].colorSpace);
      }
    }
  }
  return compactBytes;
}

for (const species of ['oak', 'fir', 'beech', 'birch', 'willow']) {
  test(species + ' builds the wounded distant tree directly with the compacted static geometry', async t => {
    await MeshoptSimplifier.ready;
    const lod = treeLOD(species, seed, bands, wound, 1, 'two-triangle');
    for (const [i, band] of bands.entries()) {
      const source = lod.levels[i + 1].object;
      const direct = treeLevel(species, seed, band, wound, 1);
      const compactBytes = checkLevel(source, direct);
      const before = resident(source), after = resident(direct);
      const saved = 1 - after.geometryBytes / before.geometryBytes;
      t.diagnostic(JSON.stringify({species, share: band.share, static: before, direct: after, compactBytes, saved}));
      assert.equal(after.triangles, before.triangles);
      assert.equal(after.textureBytes, before.textureBytes);
      assert.equal(after.geometryBytes, compactBytes);
      assert(after.geometryBytes < before.geometryBytes);
      if (band.share === .03) assert(saved >= .5, species + ' missed the 50% geometry saving at 3%');
    }
  });
}

test('only resident tubes and blade addresses invoke the source callbacks', t => {
  const {axes} = skeleton('birch', seed);
  const blade = leaf('birch', seed, 0), band = bands[1];
  const sourceSlots = axes.reduce((n, a) => n + Math.ceil(a.count / 3), 0);
  const painted = new Map(), poses = new Set();
  const settings = {
    blade, band, distantBlade: distantLeaf(blade),
    tint(color, axis, i) {
      assert.equal(i, painted.get(axis.path) ?? 0);
      painted.set(axis.path, i + 1);
      color.setScalar(.7);
    },
    pose(matrix, color, origin, tangent, random, slot, axis) {
      const key = axis.path + ':' + slot;
      assert(painted.has(axis.path) && !poses.has(key) && slot % 3 === 0);
      poses.add(key);
      matrix.identity().setPosition(origin);
      color.setScalar(.5);
    },
  };
  for (const patch of [{limit: sourceSlots - 1}, {limit: NaN}, {band: {...band, share: 0}}])
    assert.throws(() => arborLevel(axes, {...settings, ...patch}), RangeError);
  assert.equal(painted.size + poses.size, 0);
  const {wood, crown} = arborLevel(axes, {...settings, limit: sourceSlots});
  const retained = axes.filter(a => painted.has(a.path));
  assert.equal(poses.size, crown.count);
  assert(poses.size < sourceSlots / 10 && painted.size < axes.length);
  let indices = 0;
  for (const axis of retained) {
    assert.equal(painted.get(axis.path), axis.points.length);
    const sides = wood.index.getX(indices + 2) - wood.index.getX(indices) - 2;
    indices += 6 * sides * (axis.points.length - 1);
  }
  assert.equal(indices, wood.index.count);
  t.diagnostic(JSON.stringify({sourceSlots, retainedSlots: poses.size, axes: axes.length, retainedAxes: painted.size}));
});

test('the original blade mode also matches a static level without a fitted blade', async () => {
  await MeshoptSimplifier.ready;
  const control = treeLOD('fir', 42, [bands[1]]).levels[1].object;
  const direct = treeLevel('fir', 42, bands[1], [], 0, 'original');
  checkLevel(control, direct);
  assert.deepEqual(direct.userData, control.userData);
  assert.throws(() => treeLevel('fir', 42, bands[1], [], 0, 'unknown'), RangeError);
});
