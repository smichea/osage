// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import test from 'node:test';
import {PerspectiveCamera} from 'three';
import {habits, skeleton, stemBounds, treeDNA} from './habit.mjs';
import {leaf} from './leaves.mjs';
import {planTreeCell, tree, treeLevel, treeLOD, treeTransition} from './tree.mjs';

const seed = 1253;
const patch = {crown: [.31, .75, .9, .57, 1.24], secondary: .76};
const history = [{kind: 'wound', id: 1, turn: .5, height: 1.8, width: .16, length: .43, year: 1}];
const appearance = {leaf: 'oak', leafScale: 1.45, green: '#ffffff', bark: 'willow', relief: .7};

test('a resolved profile owns its controls and rejects invalid or unknown fields', () => {
  const values = [1, 1, 1, 1, 1];
  const dna = treeDNA('birch', {crown: values});
  values[0] = 2;
  assert.equal(dna.crown[0], 1);
  assert.throws(() => { dna.crown[0] = .9; }, TypeError);
  assert.throws(() => { dna.leaf = 'oak'; }, TypeError);
  for (const invalid of [null, [], {seed: 1}, {girth: Infinity}, {relief: 0}, {leafScale: '1'},
    {green: 'red'}, {leaf: 'constructor'}, {bark: ['oak']}, {secondary: 2.01}, {crown: new Array(5)},
    {crown: [1, 1]}, {crown: [1, 1, 1, NaN, 1]}, {crown: [1, 1, 1, 1, 0]}]) {
    assert.throws(() => skeleton('birch', seed, invalid), RangeError);
    assert.throws(() => stemBounds('birch', seed, invalid), RangeError);
  }
});

for (const species of Object.keys(habits)) {
  test(species + ' preserves addressed knots and transfers width once per local offset', () => {
    const source = skeleton(species, seed), model = skeleton(species, seed, patch);
    assert.deepEqual(model.stem, source.stem);
    assert.equal(model.axes.length, source.axes.length);
    const primary = source.axes.filter(a => !a.root && a.path.lastIndexOf('/') === 0);
    const lo = primary[0].knot, hi = primary.at(-1).knot;
    const parents = new Map([['', model.stem]]);
    const widths = new Map();
    for (const [i, a] of model.axes.entries()) {
      const ref = source.axes[i], parent = parents.get(a.path.slice(0, a.path.lastIndexOf('/')));
      assert.equal(a.points[0], parent.points[a.knot]);
      assert.equal(a.points.length, ref.points.length);
      for (const key of ['path', 'seed', 'knot', 'count']) assert.equal(a[key], ref[key]);
      parents.set(a.path, a);
      if (a.root) {
        assert.deepEqual(a, ref);
        continue;
      }
      if (parent === model.stem) {
        const t = (a.knot - lo) / (hi - lo);
        const scale = patch.crown.reduce((sum, x, j) => sum + x * Math.max(0, 1 - Math.abs(4*t - j)), 0);
        widths.set(a.path, scale);
      }
      const scale = widths.get('/' + a.path.split('/')[1]) * (parent === model.stem ? 1 : patch.secondary);
      for (const [j, p] of a.points.entries()) {
        assert.equal(p.y, ref.points[j].y);
        for (const key of ['x', 'z']) {
          const expected = scale * (ref.points[j][key] - ref.points[0][key]);
          assert(Math.abs(p[key] - a.points[0][key] - expected) < 1e-12);
        }
      }
    }
  });
}

test('leaf, bark and scar changes leave unrelated buffers identical', () => {
  const build = (dna, year = 1) => tree('birch', seed, 0, history, year, dna);
  const original = build(), neutral = build({}), blades = build({leaf: 'oak', leafScale: 1.45, green: '#ffffff'});
  const both = build(appearance), healed = build(appearance, 7);
  const crown = g => g.getObjectByName('foliage');
  const trunk = g => g.getObjectByName('trunk').material;
  const wood = g => g.getObjectByName('branches').geometry;
  assert.equal(original.userData.schema, 'osage.tree/1');
  assert.equal(both.userData.schema, 'osage.tree/2');
  assert.deepEqual(crown(original).instanceMatrix.array, crown(neutral).instanceMatrix.array);
  assert.deepEqual(crown(original).instanceColor.array, crown(neutral).instanceColor.array);
  assert.deepEqual(wood(original).attributes.position.array, wood(both).attributes.position.array);
  assert.deepEqual(trunk(blades).map.image.data, trunk(original).map.image.data);
  assert.notDeepEqual(trunk(blades).map.image.data, trunk(both).map.image.data);
  assert.notDeepEqual(trunk(healed).map.image.data, trunk(both).map.image.data);
  assert.equal(trunk(both).normalScale.x, 1.12 * .7);
  const expectedBlade = leaf('oak', seed, 0).scale(1.45, 1.45, 1.45);
  assert.deepEqual(crown(both).geometry.attributes.position.array, expectedBlade.attributes.position.array);
  assert.notDeepEqual(crown(original).geometry.attributes.position.array, crown(both).geometry.attributes.position.array);
  for (const other of [both, healed]) {
    assert.deepEqual(crown(blades).instanceMatrix.array, crown(other).instanceMatrix.array);
    assert.deepEqual(crown(blades).instanceColor.array, crown(other).instanceColor.array);
  }
});

test('direct, nested and transition views use one recipe, including bark planning', () => {
  const dna = treeDNA('birch', {...patch, ...appearance, girth: .46});
  const band = {distance: 25, share: .08, minRadius: .015};
  const direct = treeLevel('birch', seed, band, history, 1, 'two-triangle', dna);
  const lod = treeLOD('birch', seed, [band], history, 1, 'two-triangle', dna);
  const runtime = treeTransition('birch', seed, [band], history, 1, 8, dna);
  const distant = lod.levels[1].object;
  for (const group of [direct, distant, runtime.group]) {
    assert.deepEqual(group.userData.dna, dna);
    assert.deepEqual(group.getObjectByName('trunk').material.map.image, direct.getObjectByName('trunk').material.map.image);
  }
  for (const key of ['instanceMatrix', 'instanceColor']) {
    assert.deepEqual(distant.getObjectByName('foliage')[key].array, direct.getObjectByName('foliage')[key].array);
  }
  const camera = new PerspectiveCamera(60, 2, .1, 500);
  camera.position.set(0, 5, 24);
  const entry = {id: 'one', species: 'birch', seed, position: [0, 0, 0], dna};
  const plan = planTreeCell([entry], camera, {width: 1024, height: 512, maxBytes: 64 * 1024 ** 2});
  const reduced = treeLevel('birch', seed, {...band, textureMip: plan.levels[0].textureMip},
    history, 1, 'two-triangle', dna);
  const bytes = ['trunk', 'branches'].map(name => reduced.getObjectByName(name).material.map.image.data.byteLength);
  assert.equal(plan.baseBytes, 3 * (bytes[0] + bytes[1]));
});
