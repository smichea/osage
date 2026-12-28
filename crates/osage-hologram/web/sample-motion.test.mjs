// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import test from 'node:test';
import {Matrix4, Vector3} from 'three';
import {sampleMotion} from './sample-motion.mjs';

const width = 1024, height = 450;

test('bounds both components on the local cube, including a changing homogeneous divisor', () => {
  const point = new Vector3(), a = new Vector3(), b = new Vector3();
  const extent = 2;
  for (const sign of [-1, 1]) {
    const first = new Matrix4().set(
      1.5,  .5,    0, 1,
      -.5,   0,  .75, 2,
      .1,  -.5, -1.5, 0,
      .25,   0,  -.5, 3.5,
    );
    for (const scale of [1e-7, 1e-5, .001, .1]) {
      const next = first.clone(), m = next.elements;
      m[15] += scale * 4;
      m[3] -= scale * sign;
      m[7] += scale * sign;
      m[11] += scale;
      m[12] += scale * sign;
      m[5] -= scale;
      m[8] += scale;
      m[6] = 2; // Oblique depth row.
      const state = sampleMotion(extent, false, 3);
      assert(!state.reuse(null, first, width, height, false, false));
      assert(!state.reuse(first, next, width, height, true, false));
      for (let i = 0; i < 125; ++i) {
        point.set(i%5-2, Math.floor(i/5)%5-2, Math.floor(i/25)-2);
        a.copy(point).applyMatrix4(first);
        b.copy(point).applyMatrix4(next);
        const dx = (b.x - a.x) * width/2, dy = (b.y - a.y) * height/2;
        assert(state.x.low <= dx && dx <= state.x.high);
        assert(state.y.low <= dy && dy <= state.y.high);
      }
    }
  }
});

function shifted(pixels, w = 8) {
  const matrix = new Matrix4();
  matrix.elements[15] = w;
  matrix.elements[12] = pixels * (2 * w) / width;
  return matrix;
}

test('repeated hits never move the anchor and a reversal exits a one-sided interval', () => {
  for (const sign of [-1, 1]) {
    const state = sampleMotion(1, false, 3);
    const origin = shifted(0), anchor = shifted(sign * .02);
    const hit = (from, to) => state.reuse(from, to, width, height, true, false);
    assert(!hit(null, origin));
    assert(!hit(origin, anchor));
    assert(hit(anchor, anchor));
    for (const step of [.04, .06, .08]) assert(hit(anchor, shifted(sign * step)));
    const edge = state.x.offset + sign * state.x.pad;
    assert(!hit(anchor, shifted(edge + sign * .03)));
    assert(!hit(null, origin));
    assert(!hit(origin, anchor));
    assert(!hit(anchor, shifted(sign * .019)));
  }
});

test('rejects unsafe depth, isolates overflow and caps the symmetric comparison', () => {
  const state = sampleMotion(1, true, 0);
  const a = shifted(0), b = shifted(.01);
  assert(!state.reuse(null, a, width, height, true, false));
  assert(!state.reuse(a, b, width, height, true, false));
  assert.equal(state.x.offset, 0);
  assert.equal(state.x.pad, .05);
  assert(state.reuse(b, shifted(-.03), width, height, false, false));
  assert(!state.reuse(b, shifted(.07), width, height, false, false));
  assert.equal(state.x.pad, 0);
  assert(!state.reuse(a, b, width, height, false, false));
  assert(state.reuse(a, b, width, height, false, true));
  assert(!state.reuse(a, shifted(.11), width, height, false, true));
  assert(!state.reuse(a, shifted(0, 1.99), width, height, false, true));
});

test('a changing divisor alone can invalidate a previously reserved interval', () => {
  const state = sampleMotion(1, false, 3);
  const a = shifted(0, 2), b = shifted(0, 2.0001), c = shifted(0, 2.001);
  assert(!state.reuse(null, a, width, height, true, false));
  assert(!state.reuse(a, b, width, height, true, false));
  assert(state.x.pad > .03);
  assert(state.reuse(b, shifted(0, 2.0003), width, height, true, false));
  assert(!state.reuse(b, c, width, height, true, false));
});
