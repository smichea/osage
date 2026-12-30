// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import test from 'node:test';
import {Matrix4, PerspectiveCamera, Vector3} from 'three';
import {frondHabits} from './fronds.mjs';
import {skeleton, treeDNA, stemBounds} from './habit.mjs';
import {tree, treeLevel, treeLOD, treeTransition, planTreeCell} from './tree.mjs';
import {distantLeaf} from './leaves.mjs';
import {frondBlade} from './frond-blades.mjs';

const seed = 1253;
const wound = [{id: 1, year: 1, kind: 'wound', height: 1.8, turn: .5, width: .16, length: .43}];
const near = (a, b) => assert(Math.abs(a - b) < 1e-5, a + ' vs ' + b);
const roots = model => model.axes.filter(a => a.path.lastIndexOf('/') === 0);

test('terminal profiles own their controls and reject malformed or mixed input', () => {
  const d = structuredClone(treeDNA('palm'));
  const owned = treeDNA('palm', d);
  d.frond.spread = .68;
  assert.notEqual(owned.frond.spread, d.frond.spread);
  assert(Object.isFrozen(owned.frond) && Object.isFrozen(owned.growth));
  for (const bad of [null, {crown: []}, {growth: {}}, {frond: null}, {frond: {density: 1}}, {bark: 'birch'},
    {frond: {...d.frond, spread: 0}}, {frond: {...d.frond, lean: NaN}}, {growth: {...d.growth, start: .1}},
    {growth: {...d.growth, height: 45}}, {leafScale: 20}, {green: 'red'}, {frond: {...d.frond, colour: 1}}]) {
    assert.throws(() => skeleton('palm', seed, bad), RangeError);
    assert.throws(() => stemBounds('palm', seed, bad), RangeError);
  }
  assert.throws(() => skeleton('birch', seed, owned), RangeError);
  assert.throws(() => skeleton('fern', -1), RangeError);
});

for (const species of Object.keys(frondHabits)) {
  test(species + ' keeps the column, attachments, count and height on the two boundary profiles', () => {
    for (const high of [true, false]) {
      const growth = high
        ? {height: 40, start: .85, branches: 56, lift: 1.2, droop: 0, bend: 1, twist: 1.1}
        : {height: 3, start: .48, branches: 3, lift: 0, droop: 1, bend: 0, twist: 0};
      const frond = high ? {radius: .95, lean: .2, spread: .8, density: 1.8}
        : {radius: .03, lean: 0, spread: .12, density: .5};
      const model = skeleton(species, seed, {growth, frond});
      const {height, circumference, reach} = stemBounds(species, seed, model.dna);
      const primaries = roots(model), {stem, axes} = model;
      assert.equal(height, model.height);
      assert(height >= 2 && height <= 50);
      assert.equal(primaries.length, growth.branches);
      near(primaries[0].points[0].y, growth.start * growth.height);
      assert(stem.points.every((p,i) => (!i || p.y > stem.points[i-1].y) &&
        Math.hypot(p.x,p.z) + 1.27 * stem.radii[i] <= reach && stem.radii[i] * Math.PI * 2 <= circumference));
      const parents = new Map([['', stem]]);
      let total = 0, top = 0;
      for (const a of axes) {
        const parent = parents.get(a.path.slice(0, a.path.lastIndexOf('/')));
        assert.equal(a.points[0], parent.points[a.knot]);
        assert(!parents.has(a.path));
        parents.set(a.path, a);
        for (const p of a.points) top = Math.max(top, p.y);
        assert(a.radii.every(r => r > 0));
        total += a.count;
        if (species === 'fern') {
          if (parent === stem) assert.equal(a.count, 0);
          else assert(a.count > 0 && primaries.includes(parent));
        } else {
          assert.equal(parent, stem);
          if (species === 'fan') assert.equal(a.count, 1);
          else assert.equal(a.count % 6, 0);
        }
      }
      near(top, growth.height);
      assert(total > 0 && total <= 180000);
      const blade = frondBlade(species, seed, 0, frond.density);
      assert.equal(distantLeaf(blade).index.count, 6);
    }
  });

  test(species + ' preserves its light insertions, static levels, transitions, bark chart and blade tint', () => {
    const dna = treeDNA(species, {green: '#ffffff'});
    const light = tree(species, seed, 0, wound, 1, dna);
    const fine = tree(species, seed, 1, wound, 1, dna);
    const model = skeleton(species, seed, dna);
    assert.equal(light.userData.schema, 'osage.tree/4');
    const a = light.getObjectByName('foliage'), b = fine.getObjectByName('foliage');
    const m = new Matrix4(), n = new Matrix4(), v = new Vector3();
    let j = 0, k = 0;
    for (const rib of model.axes) {
      for (let i = 0; i < rib.count; i += 3) {
        a.getMatrixAt(j++, m);
        b.getMatrixAt(k + i, n);
        assert(m.determinant() > 0 && n.determinant() > 0);
        assert.deepEqual(m.elements.slice(12), n.elements.slice(12));
        if (species === 'fan') near(v.setFromMatrixPosition(m).distanceTo(rib.points[rib.hub]), 0);
      }
      k += rib.count;
    }
    assert.equal(j, a.count);
    assert.equal(k, b.count);
    assert(a.instanceColor.array.every(x => x >= 0 && x <= .881));
    const band = {distance: 30, share: .14, minRadius: .02};
    const direct = treeLevel(species, seed, band, wound, 1, 'two-triangle', dna);
    const resident = treeLOD(species, seed, [band], wound, 1, 'two-triangle', dna).levels[1].object;
    const transition = treeTransition(species, seed, [band], wound, 1, 8, dna);
    for (const mesh of [direct, resident, transition.group]) {
      assert.deepEqual(mesh.userData.dna, dna);
      near(mesh.getObjectByName('trunk').userData.focus[1], 1.8);
    }
    for (const key of ['instanceMatrix', 'instanceColor']) {
      assert.deepEqual(direct.getObjectByName('foliage')[key].array, resident.getObjectByName('foliage')[key].array);
    }
    const camera = new PerspectiveCamera(60, 2, .1, 500);
    camera.position.set(0, 5, 24);
    const plan = planTreeCell([{id: 'p', species, seed, dna, position: [0,0,0]}], camera,
      {width: 1024, height: 512, maxBytes: 64 * 1024 ** 2});
    const reduced = treeLevel(species, seed, {...band, textureMip: plan.levels[0].textureMip},
      wound, 1, 'two-triangle', dna);
    const maps = ['trunk', 'branches'].map(k => reduced.getObjectByName(k).material.map.image);
    assert.equal(plan.baseBytes, 3 * (maps[0].data.byteLength + maps[1].data.byteLength));
  });
}
