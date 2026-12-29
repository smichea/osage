// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import test from 'node:test';
import {Vector3} from 'three';
import {treeDNA, skeleton} from './habit.mjs';
import {defaultGrowth} from './growth.mjs';
import {defaultBloom, bloomPlan, maxHeads, seasonCover, seasons} from './bloom.mjs';
import {flowerHead, seasonalGreen} from './flowers.mjs';
import {tree, treeLevel, treeLOD, treeTransition} from './tree.mjs';

const seed = 1253;
const growth = {...defaultGrowth('birch'), branches: 6, height: 7};
const profile = b => treeDNA('birch', {growth, bloom: {...defaultBloom, ...b}});
const generate = (patch, detail = 0) => tree('birch', seed, detail, [], 0, profile(patch));
const get = (root, name) => root.getObjectByName(name);
function origins(root, name) {
  const values = [];
  for (const mesh of root.children.filter(c => c.name === name)) {
    const a = mesh.instanceMatrix.array;
    for (let n = 12; n < mesh.count * 16; n += 16) values.push(a[n] + '/' + a[n+1] + '/' + a[n+2]);
  }
  return values.sort();
}

test('bloom controls require a complete woody program and are copied by value', () => {
  const patch = structuredClone(defaultBloom);
  const own = treeDNA('oak', {growth, bloom: patch});
  patch.season = 'winter';
  assert(Object.isFrozen(own.bloom));
  assert.equal(own.bloom.season, 'spring');
  for (const species of ['fern', 'fan', 'palm']) assert.throws(() => treeDNA(species, {bloom: patch}));
  assert.throws(() => treeDNA('oak', {bloom: patch}));
  for (const bad of [{petals: 1}, {petals: 5.5}, {cover: NaN}, {colour: 'red'}, {autumn: '#fff'},
    {pose: 'left'}, {size: Infinity}, {season: 'fall'}, {peak: 0}, {habit: null}, {form: 'bud'},
    {density: -.1}, {density: 1.1}, {height: 1}, {season: undefined}]) assert.throws(() => profile(bad));
  assert.throws(() => treeDNA('birch', {growth, bloom: {}}));
  assert.throws(() => bloomPlan([{count: 180001}], 1, defaultBloom));
});

test('each head has indexed, nondegenerate faces and bounded linear colours in both budgets', () => {
  for (const form of ['open', 'bell', 'cup', 'raceme', 'sabre', 'brush']) {
    for (let petals = 3; petals <= 12; petals++) {
      const colour = petals % 2 ? '#000000' : '#ffffff';
      for (const detail of [0, 1]) {
        const g = flowerHead({...defaultBloom, form, petals, colour}, detail);
        const {normal, position, color, uv} = g.attributes;
        for (const a of [normal, color, uv]) assert.equal(a.count, position.count);
        assert(color.array.every(v => v >= 0 && v <= 1));
        assert(uv.array.every(v => v >= 0 && v <= 1));
        for (let i = 0; i < normal.count; i++)
          assert(Math.abs(new Vector3().fromBufferAttribute(normal, i).length() - 1) < 1e-6);
        const point = i => new Vector3().fromBufferAttribute(position, g.index.getX(i));
        for (let i = 0; i < g.index.count; i += 3) {
          const a = point(i);
          assert(point(i+1).sub(a).cross(point(i+2).sub(a)).length() > 1e-7);
        }
        assert(g.index.count / 3 <= (detail ? 616 : 60));
      }
    }
  }
});

test('density adds a deterministic subset, independent of leaf fall and of detail', () => {
  const {axes} = skeleton('birch', seed, profile());
  const full = bloomPlan(axes, 0, profile({density: 1}).bloom);
  assert.equal(full.heads.reduce((a, b) => a + b), maxHeads);
  const half = bloomPlan(axes, 0, profile({density: .5}).bloom);
  assert(half.heads.every((v, i) => !v || full.heads[i]));
  assert.deepEqual(full.leaves, half.leaves);
  assert(!bloomPlan(axes, 0, profile({density: 0}).bloom).heads.includes(1));
  const light = generate(), fine = generate({cover: 0}, 1), bare = generate({season: 'winter'});
  const a = get(light, 'flowers'), b = get(fine, 'flowers');
  assert.equal(light.userData.schema, 'osage.tree/5');
  for (const attr of ['instanceMatrix', 'instanceColor']) assert.deepEqual(a[attr].array, b[attr].array);
  assert.equal(get(fine, 'foliage').count, 0);
  assert.equal(get(bare, 'foliage').count, 0);
  assert.equal(get(bare, 'flowers'), undefined);
  const original = tree('birch', seed, 0, [], 0, {growth});
  const insertions = new Set(origins(original, 'foliage'));
  for (const key of origins(light, 'flowers')) assert(insertions.has(key));
  for (const obj of [light, bare]) for (const name of ['trunk', 'branches']) {
    const a = get(original, name).geometry, b = get(obj, name).geometry;
    assert.deepEqual(a.index.array, b.index.array);
    assert.deepEqual(a.attributes.position.array, b.attributes.position.array);
  }
});

test('leaf retention and colour follow the displayed season independently of the peak', () => {
  for (const [habit, fraction] of [['evergreen', 1], ['semi', .42], ['deciduous', 0]])
    assert.equal(seasonCover({...defaultBloom, season: 'winter', habit}), fraction);
  const axes = [{seed, count: 60}];
  for (const season of seasons) for (const peak of seasons) {
    const dna = profile({season, peak});
    assert.equal(bloomPlan(axes, 1, dna.bloom).heads.includes(1), season === peak);
    const green = seasonalGreen(dna).getHexString();
    assert.equal('#' + green === dna.green, season === 'summer');
  }
  const winter = generate({peak: 'winter', season: 'winter'});
  assert(get(winter, 'flowers').count > 0);
  assert.equal(get(winter, 'foliage').count, 0);
});

test('direct, resident and transitional layers keep the same attachments on live shoots', () => {
  const bands = [{distance: 10, share: .21, minRadius: .01}, {distance: 20, share: .025, minRadius: .025}];
  const dna = profile({form: 'bell'});
  const lod = treeLOD('birch', seed, bands, [], 0, 'two-triangle', dna);
  const transition = treeTransition('birch', seed, bands, [], 0, 4, dna);
  const supports = treeTransition('birch', seed, bands, [], 0, 4, {growth});
  const names = ['flowers', 'foliage'];
  for (const [i, band] of bands.entries()) {
    const direct = treeLevel('birch', seed, band, [], 0, 'two-triangle', dna);
    const resident = lod.levels[i + 1].object;
    for (const name of names) for (const attr of ['instanceMatrix', 'instanceColor'])
      assert.deepEqual(get(direct, name)[attr].array, get(resident, name)[attr].array);
  }
  let previous = Infinity;
  for (const d of [0, 9.25, 9.5, 9.75, 10, 18.5, 19, 19.5, 20]) {
    const phase = transition.setDistance(d);
    supports.setDistance(d);
    const present = new Set(origins(supports.group, 'foliage'));
    let count = 0;
    for (const name of names) {
      const points = origins(transition.group, name);
      count += points.length;
      assert(points.every(k => present.has(k)));
      assert.equal(points.length, new Set(points).size);
      if (phase % 4 === 0) assert.deepEqual(points, origins(lod.levels[phase / 4].object, name));
    }
    assert(count <= previous);
    previous = count;
  }
  const dormant = treeTransition('birch', seed, bands, [], 0, 4, profile({season: 'winter'}));
  for (const d of [0, 9.5, 20]) {
    dormant.setDistance(d);
    assert(dormant.group.children.filter(m => m.isInstancedMesh).every(m => m.count === 0 && !m.visible));
  }
});
