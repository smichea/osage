// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import test from 'node:test';
import {distantLeaf, leaf} from './leaves.mjs';

// Bounding dimensions in metres. Length includes the petiole.
const ranges = {
  oak: [.083, .120, .038, .068],
  fir: [.017, .029, .0015, .0026],
  beech: [.060, .090, .028, .041],
  birch: [.062, .095, .037, .059],
  willow: [.082, .105, .012, .020],
};

function midpoint(attr, first) {
  return Array.from({length: attr.itemSize}, (_, j) =>
    (attr.getComponent(first, j) + attr.getComponent(first + 1, j)) / 2);
}

function measure(g, detail, edgeBase = false) {
  const {position, normal, uv, color} = g.attributes;
  assert(g.isBufferGeometry && g.index);
  assert.deepEqual([position.itemSize, normal.itemSize, uv.itemSize, color.itemSize], [3, 3, 2, 3]);
  if (edgeBase) {
    assert.deepEqual(midpoint(position, 0), [0, 0, 0]);
    assert.deepEqual(midpoint(uv, 0), [.5, 0]);
  } else {
    assert.deepEqual([...position.array.slice(0, 3)], [0, 0, 0]);
  }
  for (const attr of [normal, uv, color]) assert.equal(attr.count, position.count);
  const p = position.array, index = g.index.array;
  const triangles = index.length / 3;
  const [lo, hi] = [[2, 6], [12, 32], [33, 16000]][detail];
  assert(triangles >= lo && triangles <= hi);
  const weights = new Float64Array(position.count);
  let twiceArea = 0;
  for (let i = 0; i < index.length; i += 3) {
    const a = 3 * index[i], b = 3 * index[i + 1], c = 3 * index[i + 2];
    const cross = (p[b] - p[a]) * (p[c + 1] - p[a + 1]) - (p[b + 1] - p[a + 1]) * (p[c] - p[a]);
    if (!(cross > 0)) assert.fail('Out-of-range index, degenerate face or reversed winding');
    twiceArea += cross;
    weights[a / 3] += cross;
    weights[b / 3] += cross;
    weights[c / 3] += cross;
  }
  const mean = (attr, channel) => weights.reduce((sum, w, i) =>
    sum + w * attr.getComponent(i, channel), 0) / (3 * twiceArea);
  for (let i = 0; i < position.count; i++) {
    const norm = Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i));
    if (!(Math.abs(norm - 1) < 1e-5 && normal.getZ(i) > 0)) assert.fail('Invalid front normal');
  }
  assert(uv.array.every(v => v >= 0 && v <= 1));
  assert(color.array.every(v => v > 0 && v < 3));
  assert(p.every(Number.isFinite));
  g.computeBoundingBox();
  const {min, max} = g.boundingBox;
  assert.equal(min.y, 0);
  assert(min.x < 0 && max.x > 0 && max.z > min.z);
  return {
    area: twiceArea / 2, length: max.y, width: max.x - min.x, triangles,
    centroid: [0, 1, 2].map(channel => mean(position, channel)),
    tint: [0, 1, 2].map(channel => mean(color, channel)),
    bytes: index.byteLength + Object.values(g.attributes).reduce((sum, a) => sum + a.array.byteLength, 0),
  };
}

for (const [species, [short, long, narrow, wide]] of Object.entries(ranges)) {
  test(species + ' keeps projected area, longitudinal centroid, endpoints and tint on two triangles', () => {
    const needle = species === 'fir';
    for (const seed of [0, 1, 7, 42, 1253, 0xffffffff]) {
      const source = leaf(species, seed, 0), before = measure(source, 0);
      const blade = distantLeaf(source), after = measure(blade, 0, needle);
      const {position, uv} = blade.attributes;
      assert.equal(position.count, 4);
      assert.deepEqual([...blade.index.array], [0, 1, 2, 0, 2, 3]);
      assert(Math.abs(after.area / before.area - 1) < 1e-6);
      for (const i of needle ? [1] : [0, 1, 2])
        assert(Math.abs(after.centroid[i] - before.centroid[i]) < 1e-7 * before.length);
      after.tint.forEach((v, i) => assert(Math.abs(v - before.tint[i]) < 1e-7));

      // The needle ends in two corners. Other blades end in a single point.
      const p = source.attributes.position;
      if (needle) {
        assert.deepEqual([...uv.array], [0, 0, 1, 0, 1, 1, 0, 1]);
        assert.equal(position.getY(2), before.length);
        assert.equal(position.getY(3), before.length);
        const tip = midpoint(p, p.count - 2);
        midpoint(position, 2).forEach((v, i) => assert(Math.abs(v - tip[i]) < 1e-7 * before.length));
        continue;
      }
      assert.deepEqual(position.array.slice(6, 9), p.array.slice(-3));
      for (let i = 0; i < 4; i++) {
        assert.equal(uv.getX(i), [.5, 1, .5, 0][i]);
        assert(Math.abs(uv.getY(i) - position.getY(i) / before.length) < 1e-7);
      }
    }
  });

  test(species + ' keeps its attachment and improves projected area at the middle budget', t => {
    const error = [0, 0], triangles = [0, 0, 0], bytes = [0, 0, 0];
    for (let seed = 0; seed < 32; seed++) {
      const samples = [0, 1, 2].map(detail => measure(leaf(species, seed, detail), detail));
      const close = samples[2];
      assert(close.length >= short && close.length <= long);
      assert(close.width >= narrow && close.width <= wide);
      samples.forEach((s, i) => {
        assert.equal(s.length, close.length);
        if (i < 2) error[i] += Math.abs(s.area / close.area - 1) / 32;
        triangles[i] = Math.max(triangles[i], s.triangles);
        bytes[i] = Math.max(bytes[i], s.bytes);
      });
    }
    t.diagnostic(JSON.stringify({species, meanRelativeAreaError: error, triangles, bytes}));
    assert(error[1] < error[0] && error[1] < .03);
  });
}

// Traverse the exposed right edge from the root to the tip, independent
// of vertex storage order. Interior edges occur once in each direction.
function margin(g) {
  const edges = new Set(), n = g.attributes.position.count;
  function add(a, b) {
    if (!edges.delete(b * n + a)) edges.add(a * n + b);
  }
  const index = g.index.array;
  for (let i = 0; i < index.length; i += 3) {
    add(index[i], index[i + 1]);
    add(index[i + 1], index[i + 2]);
    add(index[i + 2], index[i]);
  }
  const next = new Map([...edges].map(edge => [Math.floor(edge / n), edge % n]));
  const result = [];
  let i = 0;
  do {
    assert(next.has(i));
    const j = next.get(i);
    next.delete(i);
    i = j;
    const u = g.attributes.uv.getX(i);
    if (u > .5) result.push(2 * u - 1);
  } while (i !== 0);
  assert.equal(next.size, 0);
  return result;
}

test('inspection resolves lateral lobes, smooth margins, serrations and raised veins', () => {
  for (const species of ['oak', 'beech', 'birch', 'willow']) {
    const g = leaf(species, 1253, 2);
    const w = margin(g);
    const peaks = w.filter((x, i) => x > w[i - 1] && x > w[i + 1]);
    if (species === 'oak') assert(peaks.length === 6 || peaks.length === 7);
    if (species === 'beech') assert(peaks.length < 6);
    if (species === 'birch') assert(peaks.length >= 12);
    if (species === 'willow') assert(peaks.length >= 20);
    const {position, uv, color} = g.attributes;
    let midrib = false, secondary = false;
    for (let i = 1; i < position.count - 1; i++) {
      if (uv.getY(i) < .3 || uv.getY(i) > .76) continue;
      if (uv.getX(i) === .5 && color.getX(i) > 1.3 &&
          position.getZ(i) > .5 * (position.getZ(i - 1) + position.getZ(i + 1)) + .00001) midrib = true;
      if (uv.getX(i) > .75 && color.getX(i) > 1.2) secondary = true;
    }
    assert(midrib && secondary, species);
  }
});

test('one flattened needle has a groove and a notched tip', () => {
  const g = leaf('fir', 1253, 2);
  const {position, uv} = g.attributes;
  let tip = 0, groove = false;
  for (let i = 1; i < position.count; i++) {
    if (uv.getX(i) !== .5) continue;
    tip = Math.max(tip, uv.getY(i));
    if (uv.getY(i) > .4 && uv.getY(i) < .6 &&
        position.getZ(i) < (position.getZ(i - 1) + position.getZ(i + 1)) / 2) groove = true;
  }
  assert(tip > .96 && tip < 1 && groove);
});

test('repeatable geometry, independent storage and bounded requests', () => {
  for (const species of Object.keys(ranges)) {
    const a = leaf(species, 7), b = leaf(species, 7, 1);
    for (const key of Object.keys(a.attributes)) {
      assert.deepEqual(a.attributes[key].array, b.attributes[key].array);
      assert.notEqual(a.attributes[key].array, b.attributes[key].array);
    }
    assert.deepEqual(a.index.array, b.index.array);
    assert.notDeepEqual(a.attributes.position.array, leaf(species, 8).attributes.position.array);
  }
  for (const args of [['toString', 0], [['oak'], 0], ['oak', NaN], ['fir', 1, -1], ['birch', 2, 3]])
    assert.throws(() => leaf(...args), RangeError);
});
