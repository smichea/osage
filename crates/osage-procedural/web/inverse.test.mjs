// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import test from 'node:test';
import {overlap, rank} from './inverse.mjs';

const mask = (...labels) => Uint8Array.of(...labels);

test('known foreground, false positives and misses enter the union exactly once', () => {
  const reference = mask(1, 0, 1, 2, 2);
  assert.equal(overlap(reference, mask(1, 1, 0, 0, 1)), 1 / 3);
  assert.equal(overlap(reference, mask(1, 0, 1, 1, 0)), 1);
  assert.equal(overlap(reference, mask(0, 0, 0, 1, 1)), 0);
  assert.equal(overlap(mask(0, 2), mask(1, 1)), 0);
  assert.equal(overlap(mask(0, 2), mask(0, 1)), null);
  assert.equal(overlap(mask(2), mask(1)), null);
  assert.equal(overlap(mask(), mask()), null);
  assert.throws(() => overlap([1], mask(1)), TypeError);
  assert.throws(() => overlap(mask(1), mask(1, 0)), RangeError);
  assert.throws(() => overlap(mask(3), mask(0)), RangeError);
  assert.throws(() => overlap(mask(2), mask(2)), RangeError);
});

test('a shared width and private placements fit individuals with equal weight despite repeated views', async () => {
  const observations = [
    {views: [0, 1, 2].map(yaw => ({yaw, mask: mask(1, 0, 0, 0)}))},
    {views: [{yaw: -1, mask: mask(0, 0, 1, 1)}]},
  ];
  const narrow = {width: 1, starts: [0, 0]};
  const wide = {width: 2, starts: [0, 2]};
  const render = ({width, starts}, yaw, index) => {
    const start = starts[index];
    return new Uint8Array(4).fill(1, start, start + width);
  };
  // Pooling all four views would incorrectly select narrow, 3/4 against 5/8.
  const result = await rank(observations, [narrow, wide], render);
  assert.deepEqual(result, [
    {candidate: wide, score: 0.75, scores: [0.5, 1]},
    {candidate: narrow, score: 0.5, scores: [1, 0]},
  ]);
});

// Two markers at (seed, seed) and (3, 0), observed at time 10. Either
// projection sees evidence of a removal, but neither records its date.
function project({seed, removedAt}, yaw) {
  const image = new Uint8Array(4);
  image[Math.round(seed * (Math.cos(yaw) + Math.sin(yaw)))] = 1;
  if (removedAt == null || removedAt > 10) image[Math.round(3 * Math.cos(yaw))] = 1;
  return image;
}

test('fit first, then compare the seed-only control and tied histories on a held-out view', async () => {
  const seeds = [{seed: 1}, {seed: 2}];
  const early = {seed: 2, removedAt: 4}, late = {seed: 2, removedAt: 9};
  const observations = [{views: [{yaw: 0, mask: mask(0, 0, 1, 0)}]}];
  const fit = (candidate, yaw) => {
    assert.equal(yaw, 0);
    return project(candidate, yaw);
  };
  const [control] = await rank(observations, seeds, fit);
  const ranked = await rank(observations, [...seeds, late, early], fit);
  assert.deepEqual(ranked.map(row => row.score), [1, 1, 0.5, 0]);
  assert.deepEqual(ranked.map(row => row.candidate), [late, early, seeds[1], seeds[0]]);
  const heldOut = row => overlap(mask(0, 0, 1, 0), project(row.candidate, Math.PI / 2));
  assert.equal(heldOut(control), 0.5);
  assert.deepEqual(ranked.slice(0, 2).map(heldOut), [1, 1]);
});

test('unknown pixels preserve an ambiguity resolved by a second angle', async () => {
  const front = {yaw: 0, mask: mask(0, 0, 1, 2)};
  const side = {yaw: Math.PI / 2, mask: mask(0, 0, 1, 0)};
  const candidates = [{seed: 2}, {seed: 2, removedAt: 4}];
  const tied = await rank([{views: [front]}], candidates, project);
  assert.deepEqual(tied.map(row => row.score), [1, 1]);
  const resolved = await rank([{views: [front, side]}], candidates, project);
  assert.equal(resolved[0].candidate, candidates[1]);
  assert.deepEqual(resolved.map(row => row.score), [1, 0.75]);
});

const single = [{views: [{yaw: 0, mask: mask(1)}]}];

test('missing evidence, invalid projections and renderer failures cannot silently change the denominator', async () => {
  const predict = () => mask(1);
  for (const invalid of [[], [{views: []}], [{views: [{yaw: NaN, mask: mask(1)}]}]])
    await assert.rejects(rank(invalid, [{}], predict), RangeError);
  for (const input of [mask(), mask(2), mask(0, 2), mask(1, 3)])
    await assert.rejects(rank([{views: [{yaw: 0, mask: input}]}], [], predict), RangeError);
  await assert.rejects(rank(single, [{}], async () => mask(1)), TypeError);
  await assert.rejects(rank([...single, ...single], [{}], (_, yaw, i) => i ? mask(1, 1) : mask(1)), RangeError);
  const failure = new Error('render failed');
  await assert.rejects(rank(single, [false, true], fail => {
    if (fail) throw failure;
    return mask(1);
  }), error => error === failure);
});

test('progress starts at zero and completes once, including an empty catalogue', async () => {
  for (const catalogue of [[], [1, 2, 3]]) {
    const progress = [];
    const rows = await rank(single, catalogue, () => mask(1), {onProgress: p => progress.push(p)});
    assert.equal(rows.length, catalogue.length);
    assert.equal(progress[0], 0);
    assert.equal(progress.at(-1), 1);
    assert(progress.every((p, i) => !i || p > progress[i - 1]));
  }
});

test('cancel before rendering, between batches, or from the final synchronous render', async () => {
  const reason = new Error('superseded');
  await assert.rejects(rank(single, [{}], () => assert.fail(), {signal: AbortSignal.abort(reason)}), reason);
  const controller = new AbortController();
  const progress = [];
  let calls = 0;
  const render = () => {
    if (++calls === 1) queueMicrotask(() => controller.abort(reason));
    return mask(1);
  };
  await assert.rejects(rank(single, Array(300).fill(0), render, {
    signal: controller.signal, onProgress: p => progress.push(p),
  }), reason);
  assert(calls > 0 && calls < 300);
  assert(progress.at(-1) < 1);
  const last = new AbortController();
  await assert.rejects(rank(single, [{}], () => {
    last.abort(reason);
    return mask(1);
  }, {signal: last.signal}), reason);
});
