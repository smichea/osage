// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import test from 'node:test';
import {PerspectiveCamera, Vector3} from 'three';
import {defaultGrowth} from './growth.mjs';
import {habits, skeleton, stemBounds, treeDNA} from './habit.mjs';
import {tree, treeLevel, treeLOD, treeTransition, planTreeCell} from './tree.mjs';

const seed = 1253;
const wound = [{id: 1, year: 1, kind: 'wound', height: 1.8, turn: .5, width: .16, length: .43}];
const near = (x, y) => assert(Math.abs(x - y) < 1e-8, x + ' vs ' + y);
const primary = a => !a.root && a.path.lastIndexOf('/') === 0;
const dnaFor = (species, params) => treeDNA(species, {growth: {...defaultGrowth(species), ...params}});

test('the structural block is explicit, immutable, bounded and seed-independent', () => {
  const values = defaultGrowth('oak');
  const resolved = treeDNA('oak', {growth: values});
  values.branches++;
  assert.equal(resolved.growth.branches, 15);
  assert(Object.isFrozen(resolved.growth));
  assert(!('growth' in treeDNA('oak')));
  for (const bad of [null, {}, false, {height: 5}, {...values, twist: NaN}, {...values, start: -.1},
    {...values, branches: 6.5}, {...values, branches: 57}, {...values, height: 1.8},
    {...values, height: 67}, {...values, seed: 1}, {...values, droop: 2}, {...values, bend: '1'}]) {
    assert.throws(() => skeleton('oak', seed, {growth: bad}), RangeError);
    assert.throws(() => stemBounds('oak', seed, {growth: bad}), RangeError);
  }
});

for (const species of Object.keys(habits)) {
  test(species + ' meets the physical target, insertion, count and leaf limits at both extremes', () => {
    for (const g of [
      {height: 2.2, start: .02, branches: 3, lift: 0, droop: 1, bend: 1, twist: 1.1},
      {height: 66, start: .72, branches: 56, lift: 1.2, droop: 0, bend: 0, twist: 0},
      {height: 7.84, start: .347, branches: 17, lift: .33, droop: .5, bend: .7, twist: .12},
    ]) {
      const dna = dnaFor(species, g);
      const bounds = stemBounds(species, seed, dna);
      const {stem, axes, height} = skeleton(species, seed, dna);
      assert.equal(bounds.height, height);
      assert(height >= 2 && height <= 50);
      near(stem.points.at(-1).y, height);
      assert(stem.points.every((p, i) => !i || p.y > stem.points[i-1].y));
      const primaries = axes.filter(primary);
      assert.equal(primaries.length, g.branches);
      near(primaries[0].points[0].y, g.start * g.height);
      assert(primaries.every((p,i) => !i || (species === 'fir' ?
        p.knot >= primaries[i-1].knot : p.knot > primaries[i-1].knot)));
      const parents = new Map([['', stem]]);
      let top = 0, slots = 0;
      for (const a of axes) {
        const parent = parents.get(a.path.slice(0, a.path.lastIndexOf('/')));
        assert.equal(a.points[0], parent.points[a.knot]);
        assert(!parents.has(a.path));
        parents.set(a.path, a);
        for (const p of a.points) top = Math.max(top, p.y);
        assert(a.count >= 0);
        slots += a.count;
      }
      near(top, g.height);
      assert(slots > 0 && slots <= 180000);
    }
  });
}

test('lift, droop, curvature and progressive rotation each move a scaffold and preserve its path', () => {
  for (const s of ['beech', 'fir']) {
    const build = params => skeleton(s, seed, dnaFor(s, params)).axes.filter(primary);
    const original = build({});
    for (const field of ['lift', 'droop', 'bend', 'twist']) {
      const edited = build({[field]: .82});
      assert.deepEqual(edited.map(a => [a.path, a.knot, a.seed]), original.map(a => [a.path, a.knot, a.seed]));
      assert(edited.some((a,i) => a.points[5].distanceTo(original[i].points[5]) > 1e-4));
      for (const [i,a] of edited.entries()) assert(a.points[0].equals(original[i].points[0]));
    }
  }
});

test('one absolute wound and one profile survive the light, distant and runtime representations', () => {
  const g = dnaFor('beech', {height: 4, start: .248, branches: 4});
  const band = {distance: 25, share: .08, minRadius: .01};
  const direct = treeLevel('beech', seed, band, wound, 1, 'two-triangle', g);
  const scene = treeLOD('beech', seed, [band], wound, 1, 'two-triangle', g);
  const transition = treeTransition('beech', seed, [band], wound, 1, 8, g);
  const intact = tree('beech', seed, 0, wound, 0, g);
  const stem = skeleton('beech', seed, g).stem;
  const i = stem.points.findIndex(p => p.y >= 1.8);
  const f = (1.8 - stem.points[i-1].y) / (stem.points[i].y - stem.points[i-1].y);
  const focus = new Vector3().lerpVectors(stem.points[i-1], stem.points[i], f);
  for (const model of [direct, scene.levels[1].object, transition.group]) {
    assert.equal(model.userData.schema, 'osage.tree/3');
    assert.deepEqual(model.userData.dna, g);
    const trunk = model.getObjectByName('trunk');
    near(focus.distanceTo(new Vector3(...trunk.userData.focus)), 0);
    near(trunk.userData.radius, stem.radii[i-1]*(1-f)+stem.radii[i]*f);
    assert.notDeepEqual(trunk.material.map.image.data, intact.getObjectByName('trunk').material.map.image.data);
  }
  for (const key of ['instanceMatrix', 'instanceColor']) {
    assert.deepEqual(direct.getObjectByName('foliage')[key].array,
      scene.levels[1].object.getObjectByName('foliage')[key].array);
  }
  const camera = new PerspectiveCamera(60, 2, .1, 500);
  camera.position.set(0, 5, 24);
  const plan = planTreeCell([{id: 'one', species: 'beech', seed, position: [0,0,0], dna: g}],
    camera, {width: 1024, height: 512, maxBytes: 64 * 1024 ** 2});
  const reduced = treeLevel('beech', seed, {...band, textureMip: plan.levels[0].textureMip},
    wound, 1, 'two-triangle', g);
  const maps = ['trunk', 'branches'].map(k => reduced.getObjectByName(k).material.map.image);
  assert.equal(plan.baseBytes, 3 * (maps[0].data.byteLength + maps[1].data.byteLength));
});
