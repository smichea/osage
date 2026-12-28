// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import test from 'node:test';
import {Line3, Vector3} from 'three';
import {skeleton} from './habit.mjs';
import {treeLOD, treeTransition} from './tree.mjs';

const seed = 1253;
const bands = [{distance: 20, share: .15, minRadius: .01}, {distance: 50, share: .03, minRadius: .015}];
const origin = (mesh, i) => mesh.instanceMatrix.array.subarray(16 * i + 12, 16 * i + 15).join();

function sameGeometry(a, b, sameIndices = true) {
  if (sameIndices) assert.deepEqual(a.index.array, b.index.array);
  for (const key of ['position', 'normal', 'uv', 'color'])
    assert.deepEqual(a.attributes[key].array, b.attributes[key].array);
}

function geometryBytes(group) {
  const buffers = new Set();
  group.traverse(mesh => {
    if (!mesh.isMesh) return;
    for (const attr of [mesh.geometry.index, ...Object.values(mesh.geometry.attributes),
      mesh.instanceMatrix, mesh.instanceColor]) {
      if (attr) buffers.add(attr.array.buffer);
    }
  });
  return [...buffers].reduce((size, buffer) => size + buffer.byteLength, 0);
}

// Recover tube ranges and blade attachments from the original sweep, independently of ranks.
function supports(axes, wood, leaves) {
  const tubes = new Map(), shoots = new Map();
  const line = new Line3(), base = new Vector3(), near = new Vector3();
  let start = 0, i = 0;
  for (const {path, points, count} of axes) {
    const sides = wood[start + 2] - wood[start] - 2;
    const end = start + 6 * sides * (points.length - 1);
    tubes.set(wood[start], {path, start, end});
    start = end;
    for (let slot = 0; slot < count; slot += 3, i++) {
      base.fromArray(leaves.instanceMatrix.array, 16 * i + 12);
      assert(points.some((p, k) => k && line.set(points[k - 1], p)
        .closestPointToPoint(base, true, near).distanceToSquared(base) < 1e-12), path);
      shoots.set(origin(leaves, i), path);
    }
  }
  assert.equal(start, wood.length);
  assert.equal(shoots.size, leaves.count);
  assert.equal(i, leaves.count);
  return {tubes, shoots};
}

function drawnTubes(indices, count, source, tubes) {
  const paths = new Set();
  for (let i = 0; i < count;) {
    const {path, start, end} = tubes.get(indices[i]);
    assert(!paths.has(path) && i + end - start <= count, 'duplicate or partial tube ' + path);
    for (let j = start; j < end; j++) if (indices[i++] !== source[j]) assert.fail(path);
    paths.add(path);
  }
  for (const path of paths) {
    const parent = path.slice(0, path.lastIndexOf('/'));
    assert(!parent || paths.has(parent), 'detached axis ' + path);
  }
  return paths;
}

// Prove once that the complete instance buffer is a permutation of the static level.
function matchBlades(mesh, fixed, shoots) {
  assert(mesh.isInstancedMesh && mesh.name === 'foliage');
  sameGeometry(mesh.geometry, fixed.geometry);
  assert.equal(mesh.instanceMatrix.count, fixed.count);
  const expected = new Map(), paths = [], totals = new Map();
  for (let i = 0; i < fixed.count; i++) expected.set(origin(fixed, i), i);
  for (let i = 0; i < fixed.count; i++) {
    const key = origin(mesh, i), j = expected.get(key), path = shoots.get(key);
    assert(path && expected.delete(key), 'duplicate or moved blade ' + key);
    for (const attr of ['instanceMatrix', 'instanceColor']) {
      const {itemSize: n, array} = mesh[attr];
      for (let k = 0; k < n; k++) if (array[i * n + k] !== fixed[attr].array[j * n + k]) assert.fail(attr);
    }
    paths.push(path);
    totals.set(path, (totals.get(path) ?? 0) + 1);
  }
  return {paths, totals};
}

for (const species of ['oak', 'fir', 'beech', 'birch', 'willow']) {
  test(species + ' draws complete attached shoots within each transition budget', t => {
    const lod = treeLOD(species, seed, bands, [], 0, 'two-triangle');
    const levels = lod.levels.map(l => l.object);
    const fixed = levels.map(g => g.getObjectByName('foliage'));
    const woods = levels.map(g => g.getObjectByName('branches').geometry);
    const source = woods[0].index.array;
    const {tubes, shoots} = supports(skeleton(species, seed).axes, source, fixed[0]);
    const view = treeTransition(species, seed, bands);
    const saved = geometryBytes(lod) - geometryBytes(view.group);
    assert.equal(saved, woods.slice(1).reduce((sum, wood) => sum + wood.index.array.byteLength, 0));
    t.diagnostic(JSON.stringify({species, savedIndexBytes: saved}));
    const [trunk, branches, ...crowns] = view.group.children;
    assert.deepEqual([trunk.name, branches.name, crowns.length], ['trunk', 'branches', fixed.length]);
    sameGeometry(trunk.geometry, levels[0].getObjectByName('trunk').geometry);
    const wood = branches.geometry;
    sameGeometry(wood, woods[0], false);
    const blades = crowns.map((mesh, i) => matchBlades(mesh, fixed[i], shoots));
    const endpoints = woods.map(g => drawnTubes(g.index.array, g.index.count, source, tubes));
    const budget = fixed.map((mesh, i) => woods[i].index.count + mesh.count * mesh.geometry.index.count);

    for (const [level, {distance}] of bands.entries()) {
      const at = step => view.setDistance(distance * (0.9 + step / 160));
      const counts = () => [wood.drawRange.count, ...crowns.map(mesh => mesh.count)];
      let previous = Infinity;
      for (let step = 0; step <= 16; step++) {
        at(step);
        const {start, count} = wood.drawRange;
        assert(trunk.visible && branches.visible && start === 0 && count <= wood.index.count);
        const drawn = drawnTubes(wood.index.array, count, source, tubes);
        const owners = new Set();
        let cost = count;
        for (const [i, mesh] of crowns.entries()) {
          assert.equal(mesh.visible, mesh.count > 0);
          assert.equal(mesh.visible, (i === level && step < 16) || (i === level + 1 && step > 0));
          cost += mesh.count * mesh.geometry.index.count;
          const seen = new Map(), {paths, totals} = blades[i];
          for (let j = 0; j < mesh.count; j++) seen.set(paths[j], (seen.get(paths[j]) ?? 0) + 1);
          for (const [path, n] of seen) {
            assert(drawn.has(path) && !owners.has(path) && n === totals.get(path), path);
            owners.add(path);
          }
        }
        for (const path of endpoints[level + 1]) assert(drawn.has(path), 'missing tube ' + path);
        for (const path of blades[level + 1].totals.keys()) assert(owners.has(path), 'missing shoot ' + path);
        assert(cost <= previous && cost <= budget[level] && cost >= budget[level + 1]);
        previous = cost;
        if (step === 0 || step === 16) {
          const i = step === 0 ? level : level + 1;
          assert.equal(crowns[i].count, fixed[i].count);
          assert.deepEqual(drawn, endpoints[i]);
        }
        const centre = counts();
        for (const offset of [.49, -.49]) {
          at(step + offset);
          assert.deepEqual(counts(), centre, 'round to the nearest step from either direction');
        }
      }
    }
  });
}

test('preparation exposes only empty extra batches and restores culling after a failed frame', () => {
  const view = treeTransition('birch', seed, bands);
  const crowns = view.group.children.filter(m => m.isInstancedMesh);
  crowns[2].frustumCulled = false;
  const snapshot = () => crowns.map(m => [m.count, m.visible, m.frustumCulled]);
  for (const distance of [0, 19, 50]) {
    view.setDistance(distance);
    const before = snapshot();
    const during = before.map(([n, visible, cull]) => n ? [n, visible, cull] : [0, true, false]);
    assert.deepEqual(view.prepare(snapshot), during);
    assert.deepEqual(snapshot(), before);
    assert.throws(() => view.prepare(() => { throw new Error('test frame failed'); }), /test frame failed/);
    assert.deepEqual(snapshot(), before);
  }
});
