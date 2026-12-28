// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import test from 'node:test';
import {Line3, Vector3} from 'three';
import {derive, foliage} from '../../../../crates/osage-procedural/web/arbor.mjs';
import {stemSurface} from '../../../../crates/osage-procedural/web/stem-surface.mjs';
import {skeleton} from './habit.mjs';
import {tree, trunkMap} from './tree.mjs';
import {bark} from './bark.mjs';

const species = ['oak', 'fir', 'beech', 'birch', 'willow'];
const injury = {id: 1, year: 1, kind: 'wound', height: 1.8, turn: .5, width: .16, length: .43};
const channels = ['color', 'normal', 'roughness'];

// These ranges distinguish the five authored forms in the fixture.
// They are not estimates of natural variation in a population.
test('three seeds retain their branch addresses and characteristic crowns', () => {
  const heights = new Map(species.map(k => [k, new Set()]));
  for (const seed of [0, 1253, 0xffffffff]) {
    for (const kind of species) {
      const {stem, axes} = skeleton(kind, seed);
      heights.get(kind).add(stem.points.at(-1).y);
      const parents = new Map([['', stem]]);
      const whorls = new Map();
      let reach = 0, top = 0, rise = 0, shoots = 0;
      for (const a of axes) {
        const split = a.path.lastIndexOf('/');
        const parent = parents.get(a.path.slice(0, split));
        assert(!parents.has(a.path) && parent);
        assert.equal(a.seed, derive(parent.seed, Number(a.path.slice(split + 1))));
        assert(a.points[0].equals(parent.points[a.knot]));
        assert.equal(a.radii.length, a.points.length);
        assert(a.radii.every(r => r > 0 && Number.isFinite(r)));
        parents.set(a.path, a);
        if (parent === stem && !a.root) whorls.set(a.knot, (whorls.get(a.knot) ?? 0) + 1);
        const end = a.points.at(-1);
        reach = Math.max(reach, Math.hypot(end.x, end.z));
        top = Math.max(top, end.y);
        if (a.count) {
          shoots++;
          rise += end.y - a.points[0].y;
        }
      }
      const aspect = 2 * reach / top;
      const mean = rise / shoots;
      if (kind === 'oak') assert(aspect > 1.2 && mean > 0);
      if (kind === 'beech') assert(aspect > .75 && aspect < 1.2 && mean > 0);
      if (kind === 'birch') assert(aspect < .85 && mean < -.5 && mean > -1.5);
      if (kind === 'willow') assert(aspect > 1 && mean < -3);
      if (kind === 'fir') {
        assert(aspect < .75 && Math.abs(mean) < .1);
        assert(whorls.size > 10 && [...whorls.values()].every(n => n >= 5));
      }
    }
  }
  for (const distinct of heights.values()) assert.equal(distinct.size, 3);
});

function triangles(group) {
  return group.children.reduce((sum, m) => sum + m.geometry.index.count / 3 * (m.count ?? 1), 0);
}

for (const kind of species) {
  test(kind + ' retains stem rings and leaf insertions as the triangle budget changes', t => {
    const seed = 1253;
    const model = skeleton(kind, seed);
    const coarse = tree(kind, seed, 0), fine = tree(kind, seed, 1);
    const [a, b] = [coarse, fine].map(g => g.getObjectByName('trunk'));
    assert.deepEqual(a.userData, b.userData);
    const p = a.geometry.attributes.position, q = b.geometry.attributes.position;
    const rings = model.stem.points.length;
    const low = p.count / rings, high = q.count / rings;
    const stride = (high - 1) / (low - 1);
    assert(Number.isInteger(stride) && stride > 1);
    for (let ring = 0; ring < rings; ring++) {
      for (let col = 0; col < low; col++) {
        const v = new Vector3().fromBufferAttribute(p, ring * low + col);
        assert(v.equals(new Vector3().fromBufferAttribute(q, ring * high + col * stride)));
        if (col === low - 1) assert(v.equals(new Vector3().fromBufferAttribute(p, ring * low)));
      }
    }

    const [proxy, full] = [coarse, fine].map(g => g.getObjectByName('foliage'));
    const line = new Line3(), pos = new Vector3(), nearest = new Vector3();
    let i = 0, j = 0;
    for (const shoot of model.axes) {
      for (let slot = 0; slot < shoot.count; slot++, j++) {
        pos.fromArray(full.instanceMatrix.array, j * 16 + 12);
        const attached = shoot.points.some((v, k) => k && line.set(shoot.points[k - 1], v)
          .closestPointToPoint(pos, true, nearest).distanceToSquared(pos) < 1e-12);
        if (!attached) assert.fail('Leaf detached from ' + shoot.path);
        if (slot % 3) continue;
        if (!pos.equals(nearest.fromArray(proxy.instanceMatrix.array, i * 16 + 12)))
          assert.fail('Lower detail moved leaf ' + shoot.path + '/' + slot);
        i++;
      }
    }
    assert.equal(i, proxy.count);
    assert.equal(j, full.count);
    assert(i > 0 && i < j && triangles(coarse) < triangles(fine));
    t.diagnostic(JSON.stringify({kind, leaves: [i, j], triangles: [triangles(coarse), triangles(fine)]}));
  });
}

// Compare all four bytes per texel, including unaffected bark. In particular
// the original texture's one-metre repeat cannot stamp another wound.
function footprint(before, after, height) {
  const {width: w, height: h} = before;
  const changed = [];
  for (const key of channels) {
    const old = new Uint32Array(before[key].buffer), next = new Uint32Array(after[key].buffer);
    let count = 0, u = 0, y = 0;
    for (let i = 0; i < old.length; i++) {
      if (old[i] === next[i]) continue;
      const turn = (i % w + .5) / w, metre = (Math.floor(i / w) + .5) * height / h;
      if (Math.abs(turn - .5) > .11 || Math.abs(metre - injury.height) > .30)
        assert.fail('Unrelated ' + key + ' texel changed at ' + turn + ', ' + metre);
      count++;
      u += turn;
      y += metre;
    }
    assert(count > 0 && Math.abs(u / count - .5) < .01 && Math.abs(y / count - injury.height) < .02);
    changed.push(count);
  }
  return changed;
}

test('one birch wound changes three local maps at source and reduced resolutions', () => {
  const model = skeleton('birch', 1253);
  for (const size of [256, 512]) {
    const tile = bark(model.species, model.seed, size);
    for (const mip of size === 256 ? [0, 1, 2, 3] : [0]) {
      const before = trunkMap(model, tile, [], 0, mip);
      const at = year => trunkMap(model, tile, [injury], year, mip);
      assert.deepEqual(at(0), before);
      const fresh = at(1), older = at(7);
      const initial = footprint(before, fresh, model.height);
      const remaining = footprint(before, older, model.height);
      assert(remaining.every((count, i) => count < initial[i]));
      assert.deepEqual(at(1), fresh);
      assert.deepEqual(trunkMap(model, tile, [], 7, mip), before);
    }
  }
});

function flatStem(history, options = {}) {
  const size = 256;
  const tile = {size};
  for (const key of channels) tile[key] = new Uint8Array(4 * size * size).fill(255);
  return stemSurface(tile, {height: 3, radiusAt: () => .18, seed: 1253, history, year: 1, ...options});
}

test('a seam-crossing wound on uniform bark is exactly the same mark rotated half a turn', () => {
  const front = flatStem([injury]), back = flatStem([{...injury, turn: 0}]);
  const w = front.width;
  for (const key of channels) {
    const a = new Uint32Array(front[key].buffer), b = new Uint32Array(back[key].buffer);
    const y = Math.floor(front.height * injury.height / 3);
    assert(b[y * w] !== 0xffffffff && b[y * w + w - 1] !== 0xffffffff);
    for (let i = 0; i < b.length; i++) if (b[i] !== a[i ^ (w / 2)]) assert.fail('Discontinuous ' + key);
  }
});

test('invalid recipes, duplicate IDs, unordered dates and excessive foliage are rejected', () => {
  for (const seed of [-1, .2, 2 ** 32, NaN]) assert.throws(() => skeleton('oak', seed), RangeError);
  assert.throws(() => skeleton(['oak'], 1), RangeError);
  assert.throws(() => tree('__proto__', 1), RangeError);
  assert.throws(() => tree('oak', 1, 2), RangeError);
  assert.throws(() => foliage([{count: 101}], null, 1, null, 100), RangeError);
  for (const bad of [{kind: 'unknown'}, {id: .5}, {year: NaN}, {turn: 1}, {height: 3}, {width: 0}, {length: -1}])
    assert.throws(() => flatStem([{...injury, ...bad}]), RangeError);
  assert.throws(() => flatStem([injury, injury]), RangeError);
  assert.throws(() => flatStem([injury, {...injury, id: 2, year: 0}]), RangeError);
  for (const options of [{year: NaN}, {height: '3'}, {foot: 1.1}, {closure: NaN}, {radiusAt: null}])
    assert.throws(() => flatStem([injury], options), RangeError);
  for (const invalid of [NaN, Infinity, 0, -.2]) {
    assert.throws(() => flatStem([], {radiusAt: () => invalid}), RangeError);
    assert.throws(() => flatStem([injury], {radiusAt: y => y === injury.height ? invalid : .18}), RangeError);
  }
});
