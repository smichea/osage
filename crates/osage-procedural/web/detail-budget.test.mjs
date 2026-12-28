// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import test from 'node:test';
import {budgetDetail} from './detail-budget.mjs';
import {Vector2} from 'three';
import {barkDetail} from './bark-budget.mjs';
import {surfaceDetail} from './surface-budget.mjs';
import {latheDetail} from './lathe-detail.mjs';

const level = (key, bytes, error, textureSize) =>
  textureSize === undefined ? {key, bytes, error} : {key, bytes, error, textureSize};
const mesh = {id: 'mesh', levels: [level(0, 0, 7), level(6, 5, 2), level(12, 6, .75)]};
const tile = {id: 'tile', levels: [level('low', 1, 6, 4), level('high', 9, 2, 8)]};
const chart = (a, b, c, d) => ({id: 'chart', levels: [
  level(3, 2, a, 3), level(2, 6, b, 6), level(1, 9, c, 7), level(0, 20, d, 10),
]});
const placements = [tile, chart(8, 3, 3, .25), mesh, chart(6, 5, 4, .5)];

test('shared charts cost once and the worst error matches every exhaustive budget optimum', () => {
  // The placement with the highest error changes after the first upgrade.
  const resources = [chart(8, 5, 4, .5), mesh, tile];
  const all = [];
  for (const a of resources[0].levels) for (const b of mesh.levels) for (const c of tile.levels)
    all.push({bytes: a.bytes + b.bytes + c.bytes, size: Math.max(a.textureSize, c.textureSize),
      worst: Math.max(1, a.error, b.error, c.error)});
  for (const maxTextureSize of [4, 6, 7, 8, 10]) for (let maxBytes = 3; maxBytes <= 35; maxBytes++) {
    const caps = {maxBytes, maxTextureSize};
    const plan = budgetDetail(placements, caps);
    assert.ok(plan.ok);
    assert.deepEqual(plan, budgetDetail([...placements].reverse(), caps));
    assert.deepEqual(plan.levels.map(l => l.id), ['chart', 'mesh', 'tile']);
    const selected = plan.levels.map(({key, bytes, error}, i) => {
      const expected = resources[i].levels.find(l => l.key === key);
      assert.equal(bytes, expected.bytes);
      assert.equal(error, expected.error);
      assert.ok((expected.textureSize ?? 0) <= maxTextureSize);
      return expected;
    });
    assert.equal(plan.bytes, selected.reduce((sum, l) => sum + l.bytes, 0));
    assert.ok(plan.bytes <= maxBytes);
    const fits = all.filter(p => p.bytes <= maxBytes && p.size <= maxTextureSize);
    assert.equal(Math.max(1, ...selected.map(l => l.error)), Math.min(...fits.map(p => p.worst)));
  }
});

test('one byte or one texel below the shared minimum rejects all resources', () => {
  for (const caps of [{maxBytes: 2}, {maxBytes: 35, maxTextureSize: 3}])
    assert.deepEqual(budgetDetail(placements, caps),
      {ok: false, minimumBytes: 3, minimumTriangles: 0, minimumSize: 4, bytes: 0, triangles: 0, levels: []});
});

test('ties prefer the smallest additional cost, then the stable id', () => {
  const pair = (id, from, to) => ({id, levels: [level('lo', from, 3), level('hi', to, 0)]});
  const entries = [pair('z', 12, 15), pair('b', 4, 7), pair('a', 0, 4)];
  const {levels} = budgetDetail(entries, {maxBytes: 20});
  assert.deepEqual(levels.map(l => [l.id, l.key]), [['a', 'lo'], ['b', 'hi'], ['z', 'lo']]);
});

test('skip equal errors, continue past unaffordable upgrades and stop at one pixel', () => {
  const flat = {id: 'flat', levels: [level(0, 0, 9), level(1, 2, 9), level(2, 7, 1), level(3, 8, 0)]};
  for (const [maxBytes, keys] of [[0, [0, 0]], [5, [0, 6]], [7, [2, 0]], [20, [2, 12]]])
    assert.deepEqual(budgetDetail([flat, mesh], {maxBytes}).levels.map(l => l.key), keys);
});

test('a repeated id requires identical ordered keys, costs and dimensions', () => {
  for (const patch of [{key: 'other'}, {bytes: 10}, {textureSize: 9}]) {
    const other = {id: tile.id, levels: [tile.levels[0], {...tile.levels[1], ...patch}]};
    assert.throws(() => budgetDetail([tile, other], {maxBytes: 35}), RangeError);
  }
  assert.throws(() => budgetDetail([tile, {...tile, levels: tile.levels.slice(1)}], {maxBytes: 35}), RangeError);
});

test('reject malformed ladders and caps even when nothing can be allocated', () => {
  const reject = entry => assert.throws(() => budgetDetail([entry], {maxBytes: 0}), RangeError);
  reject({...tile, id: ''});
  reject({...tile, levels: []});
  for (const patch of [{key: ''}, {key: 'low'}, {key: 1.5}, {key: 2 ** 53}, {bytes: 1},
    {bytes: 2 ** 53}, {bytes: 3.5}, {error: 7}, {error: -1}, {error: Infinity}, {error: NaN},
    {textureSize: 3}, {textureSize: 4.5}, {textureSize: 2 ** 53}])
    reject({...tile, levels: [tile.levels[0], {...tile.levels[1], ...patch}]});
  for (const patch of [{bytes: -1}, {textureSize: -1}])
    reject({...tile, levels: [{...tile.levels[0], ...patch}]});
  for (const caps of [{maxBytes: -1}, {maxBytes: Infinity}, {maxBytes: 3, maxTextureSize: -1}])
    assert.throws(() => budgetDetail(placements, caps), RangeError);
});

test('one shared mesh costs bytes once, triangles per placement, under both limits', () => {
  const shape = (id, demand) => ({id, levels: [1, 2, 4].map(key => ({
    key, bytes: 5 * key, triangles: 2 * key, error: demand / key,
  }))});
  const entries = [shape('p', 9), shape('q', 7), shape('p', 1)];
  const all = [];
  for (const p of [1, 2, 4]) for (const q of [1, 2, 4])
    all.push({bytes: 5 * (p + q), triangles: 2 * (2 * p + q), error: Math.max(9 / p, 7 / q)});
  for (const maxBytes of [9, 10, 15, 20, 25, 30, 40]) for (let maxTriangles = 5; maxTriangles <= 24; maxTriangles++) {
    const plan = budgetDetail(entries, {maxBytes, maxTriangles});
    const feasible = all.filter(p => p.bytes <= maxBytes && p.triangles <= maxTriangles);
    assert.deepEqual([plan.minimumBytes, plan.minimumTriangles], [10, 6]);
    assert.equal(plan.ok, feasible.length > 0);
    if (!plan.ok) {
      assert.deepEqual([plan.bytes, plan.triangles, plan.levels], [0, 0, []]);
      continue;
    }
    const [p, q] = plan.levels;
    assert.equal(p.triangles, 4 * p.key);
    assert.equal(q.triangles, 2 * q.key);
    assert.equal(plan.triangles, p.triangles + q.triangles);
    assert.equal(plan.bytes, 5 * (p.key + q.key));
    assert(plan.triangles <= maxTriangles && plan.bytes <= maxBytes);
    assert.equal(Math.max(p.error, q.error), Math.min(...feasible.map(p => p.error)));
  }
});

test('reject inconsistent draw costs and unsafe totals without writing to caller data', () => {
  const options = {maxBytes: 100};
  const item = triangles => ({id: 'x', levels: [{key: 1, bytes: 10, error: 2, triangles}]});
  for (const value of [-1, 1.1, Infinity, NaN]) {
    assert.throws(() => budgetDetail([item(value)], options), RangeError);
    assert.throws(() => budgetDetail([item(1)], {...options, maxTriangles: value}), RangeError);
  }
  assert.throws(() => budgetDetail([item(1), item(2)], options), RangeError);
  const a = item(Number.MAX_SAFE_INTEGER);
  assert.throws(() => budgetDetail([a, a], options), RangeError);
  const b = item(5);
  b.levels.push({key: 2, bytes: 12, error: 1, triangles: 4});
  assert.throws(() => budgetDetail([b], options), RangeError);
  const entries = [chart(7, 5, 2, 1), chart(10, 3, 3, 0)];
  const original = structuredClone(entries);
  budgetDetail(entries, options);
  assert.deepEqual(entries, original);
});

test('two load views of the same resources outperform every fixed split of the pool', () => {
  const maxBytes = 2.25 * 1024 ** 2, maxTriangles = 128;
  const post = latheDetail('post', [new Vector2(.25, 0), new Vector2(.2, 3)], 150);
  const views = [[60, 48], [8, 448]].map(([pixelsPerMetre, pixels]) => [
    barkDetail({id: 'wood', height: 10, circumference: 2, pixelsPerMetre}),
    surfaceDetail('stone', pixels), post,
  ]);
  // Each fixed resource sub-budget admits a highest affordable level
  // regardless of the view. Enumerate all such maxima, including slack.
  const maxima = views[0].map((resource, i) => resource.levels.map((l, j) =>
    ({...l, error: Math.max(l.error, views[1][i].levels[j].error)})));
  let fixed = Infinity;
  for (const a of maxima[0]) for (const b of maxima[1]) for (const c of maxima[2])
    if (a.bytes + b.bytes + c.bytes <= maxBytes && c.triangles <= maxTriangles)
      fixed = Math.min(fixed, Math.max(1, a.error, b.error, c.error));
  assert.equal(fixed, 1.75);
  for (const view of views) {
    const plan = budgetDetail(view, {maxBytes, maxTriangles});
    assert(plan.ok && plan.bytes <= maxBytes && plan.triangles <= maxTriangles);
    assert(plan.levels.every(l => l.error <= 1));
  }
});
