// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import test from 'node:test';
import {LatheGeometry, Vector2} from 'three';
import {latheDetail} from './lathe-detail.mjs';

const profile = [new Vector2(0, -.1), new Vector2(.125, -.1), new Vector2(.25, .6), new Vector2(.04, 1)];

function measured(points, level) {
  const geometry = new LatheGeometry(points, level.key);
  assert.equal(level.triangles, geometry.index.count / 3);
  const buffers = [geometry.index, ...Object.values(geometry.attributes)];
  assert.equal(level.bytes, buffers.reduce((sum, a) => sum + a.array.byteLength, 0));
  return geometry;
}

test('lathe levels match resident geometry and the largest projected chord deficit', () => {
  const pixels = 320;
  const {id, levels} = latheDetail('post', profile, pixels);
  assert.equal(id, 'post');
  assert.deepEqual(levels.map(l => l.key), [8, 16, 32, 64]);
  for (const level of levels) {
    assert.deepEqual(Object.keys(level).sort(), ['bytes', 'error', 'key', 'triangles']);
    const {position, uv} = measured(profile, level).attributes;
    assert.equal(uv.getX(0), 0);
    assert.equal(uv.getX(position.count - 1), 1);
    let worst = 0;
    for (let i = 0; i < position.count - profile.length; i++) {
      const j = i + profile.length;
      const x = (position.getX(i) + position.getX(j)) / 2;
      const z = (position.getZ(i) + position.getZ(j)) / 2;
      worst = Math.max(worst, profile[i % profile.length].x - Math.hypot(x, z));
    }
    assert(Math.abs(level.error - pixels * worst) < 1e-5);
  }
});

test('the first reserved index changes the width of the entire index buffer', () => {
  for (const [rows, sectors, vertices, width] of [[3, 21844, 65535, 2], [2, 32767, 65536, 4]]) {
    const points = profile.slice(1, 1 + rows);
    const [level] = latheDetail('rim', points, 0, [sectors]).levels;
    const mesh = measured(points, level);
    assert.equal(mesh.attributes.position.count, vertices);
    assert.equal(mesh.index.array.BYTES_PER_ELEMENT, width);
    assert.equal(level.error, 0);
  }
});

test('custom sectors preserve the requested keys and reject invalid profiles or demands', () => {
  const levels = latheDetail('post', profile, 0, [3, 7, 11]).levels;
  assert.deepEqual(levels.map(l => [l.key, l.error]), [[3, 0], [7, 0], [11, 0]]);
  for (const sectors of [[], null, [2], [3, 3], [8, 7], [5.5], [Infinity], [2 ** 32]])
    assert.throws(() => latheDetail('post', profile, 1, sectors), RangeError);
  for (const point of [null, {x: 1, y: 1}, new Vector2(-1, 1), new Vector2(1, NaN), new Vector2(Infinity, 1)])
    assert.throws(() => latheDetail('post', [profile[1], point], 1), RangeError);
  for (const points of [null, [], [profile[1]], [new Vector2(), new Vector2(0, 1)]])
    assert.throws(() => latheDetail('post', points, 1), RangeError);
  for (const density of [-1, NaN, -Infinity, '1'])
    assert.throws(() => latheDetail('post', profile, density), RangeError);
  for (const id of ['', 1, null]) assert.throws(() => latheDetail(id, profile, 1), RangeError);
});

test('near-plane demand stays finite and favours the finest affordable mesh', () => {
  const {levels} = latheDetail('close', profile, Infinity);
  assert(levels.every(l => Number.isFinite(l.error) && l.error > 1));
  assert(levels.slice(1).every((l, i) => l.error < levels[i].error));
});
