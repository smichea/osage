// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import test from 'node:test';
import {barkCost, budgetBark} from './bark-budget.mjs';

// Count each WebGL level from the original dimensions, including the 1-wide tail.
function storage(width, rows) {
  function pixels(height) {
    let total = 0;
    for (let d = 1; d <= Math.max(width, height); d *= 2)
      total += Math.max(1, Math.floor(width / d)) * Math.max(1, Math.floor(height / d));
    return total;
  }
  return {width, rows, baseBytes: 12 * width * (width + rows), bytes: 12 * (pixels(width) + pixels(rows))};
}

test('three RGBA8 maps per chart and tile include odd rows and the 4096-row clamp before reduction', () => {
  for (const [height, size, rows] of [[2, 256, 256], [9.09, 256, 1164], [3.01, 512, 771], [50, 1024, 4096]])
    for (const mip of [0, 1, 2, 3])
      assert.deepEqual(barkCost(height, mip, size), storage(size >> mip, rows >> mip));
});

const trees = [
  {id: 'a', height: 2.003, circumference: .5, pixelsPerMetre: 195},
  {id: 'b', height: 9.09, circumference: 4, pixelsPerMetre: 91},
  {id: 'c', height: 50, circumference: 1, pixelsPerMetre: 69},
];
const choices = trees.map(({height, circumference, pixelsPerMetre}, i) =>
  [0, 1, 2, 3].map(mip => {
    const cost = storage(256 >> mip, [257, 1164, 4096][i] >> mip);
    const ratio = pixelsPerMetre * Math.max(height / cost.rows, circumference / cost.width, 1 / cost.width);
    return {...cost, ratio};
  }));

function measure(levels) {
  return {
    bytes: levels.reduce((sum, level) => sum + level.bytes, 0),
    baseBytes: levels.reduce((sum, level) => sum + level.baseBytes, 0),
    size: Math.max(...levels.map(level => Math.max(level.width, level.rows))),
    worst: Math.max(...levels.map(level => level.ratio)),
  };
}

test('worst undersampling matches exhaustive search at every affordable combination and dimension cap', () => {
  const all = [];
  for (const a of choices[0]) for (const b of choices[1]) for (const c of choices[2])
    all.push(measure([a, b, c]));
  const sizes = new Set(all.map(p => p.size));
  for (const maxTextureSize of sizes) for (const {bytes: maxBytes} of all) {
    const feasible = all.filter(p => p.bytes <= maxBytes && p.size <= maxTextureSize);
    if (!feasible.length) continue;
    const caps = {maxBytes, maxTextureSize};
    const plan = budgetBark([trees[2], trees[0], trees[1]], caps);
    assert.ok(plan.ok);
    assert.deepEqual(plan.levels.map(l => l.id), ['a', 'b', 'c']);
    const actual = measure(plan.levels.map(({textureMip}, i) => choices[i][textureMip]));
    assert.equal(plan.bytes, actual.bytes);
    assert.equal(plan.baseBytes, actual.baseBytes);
    assert.ok(actual.bytes <= maxBytes && actual.size <= maxTextureSize);
    assert.equal(actual.worst, Math.min(...feasible.map(p => p.worst)));
  }
});

test('below either minimum the whole cell is refused with its exact requirements', () => {
  const {bytes, size} = measure(choices.map(options => options[3]));
  for (const caps of [{maxBytes: bytes - 1}, {maxBytes: bytes, maxTextureSize: size - 1}]) {
    const plan = budgetBark(trees, caps);
    assert.equal(plan.ok, false);
    assert.equal(plan.minimumBytes, bytes);
    assert.equal(plan.minimumSize, size);
    assert.deepEqual(plan.levels, []);
    assert.equal(plan.bytes, 0);
    assert.equal(plan.baseBytes, 0);
  }
});

test('equal demand favours cheaper upgrades before stable ids, regardless of input order', () => {
  const pair = [{...trees[1], id: 'a'}, {...trees[1], id: 'z', height: 2}];
  const maxBytes = choices[1][2].bytes + choices[0][3].bytes;
  assert.deepEqual(budgetBark(pair, {maxBytes}).levels.map(l => l.textureMip), [3, 2]);

  const entries = ['z', 'a', 'm'].map(id => ({...trees[0], id}));
  const caps = {maxBytes: 2 * choices[0][3].bytes + choices[0][2].bytes};
  const plan = budgetBark(entries, caps);
  assert.deepEqual(plan, budgetBark([...entries].reverse(), caps));
  assert.deepEqual(plan.levels.map(l => [l.id, l.textureMip]), [['a', 2], ['m', 3], ['z', 3]]);
});

test('already resolved bark stays coarse even when the finest level fits', () => {
  const caps = {maxBytes: choices[0][0].bytes};
  for (const pixelsPerMetre of [0, 16])
    assert.equal(budgetBark([{...trees[0], height: 2, pixelsPerMetre}], caps).levels[0].textureMip, 3);
});

test('duplicate ids and invalid chart inputs fail before admission', () => {
  const caps = {maxBytes: 1};
  assert.throws(() => budgetBark([trees[0], {...trees[0]}], caps), RangeError);
  for (const bad of [{id: ''}, {height: 1}, {height: 51}, {circumference: 0},
    {pixelsPerMetre: -1}, {pixelsPerMetre: Infinity}, {pixelsPerMetre: NaN}])
    assert.throws(() => budgetBark([{...trees[0], ...bad}], caps), RangeError);
  for (const mip of [-1, 1.5, 4]) assert.throws(() => barkCost(10, mip), RangeError);
});
