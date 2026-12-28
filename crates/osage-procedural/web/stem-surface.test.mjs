// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import test from 'node:test';
import {barkMip, stemSurface} from './stem-surface.mjs';

const channels = ['color', 'normal', 'roughness'];
const tile = {size: 256};
for (const key of channels) tile[key] = new Uint8Array(4 * tile.size ** 2);
for (let y = 0; y < tile.size; y++) for (let x = 0; x < tile.size; x++) {
  const i = 4 * (y * tile.size + x);
  tile.color.set([(73 * x + y) & 255, (17 * y + x) & 255, (x ^ (5 * y)) & 255, 255], i);
  const u = Math.sin(.73 * x + .19 * y), v = Math.cos(.27 * x - .59 * y);
  const scale = 127.5 / Math.hypot(u, v, 1);
  tile.normal.set([u, v, 1].map(n => Math.round(127.5 + n * scale)), i);
  tile.normal[i + 3] = 255;
  const r = (47 * x + 23 * y) & 255;
  tile.roughness.set([r, r, r, 255], i);
}

const height = 391 / 128;
const seam = {kind: 'wound', id: 9, year: 1, turn: 0, height: 1.8, length: .51, width: .25};
const overlap = {...seam, id: 3, turn: .023, height: 1.85};
const top = {...seam, id: 6, year: 3, turn: .5, height: height - .01};
const options = {height, seed: 1253, radiusAt: () => .18, foot: .7, history: [seam, overlap, top], year: 4};

const linear = Array.from({length: 256}, (_, i) => {
  const s = i / 255;
  return s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4;
});
const srgb = v => Math.round(255 * (v <= .0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - .055));

// Intersect each destination rectangle with the original texels on a
// common integer grid. No intermediate mip or rounded row boundaries.
function spans(input, output) {
  return Array.from({length: output}, (_, i) => {
    const lo = i * input, hi = lo + input, span = [];
    for (let j = Math.floor(lo / output); j * output < hi; j++)
      span.push([j, Math.min(hi, (j + 1) * output) - Math.max(lo, j * output)]);
    return span;
  });
}

function checkArea(source, result, k) {
  const {width, height, normal, roughness} = result;
  assert.deepEqual([width, height], [source.width >> k, source.height >> k]);
  for (const key of channels) assert.equal(result[key].length, width * height * 4);
  const xs = spans(source.width, width), ys = spans(source.height, height);
  const area = source.width * source.height;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const rgb = [0, 0, 0], n = [0, 0, 0];
    let rough = 0;
    for (const [j, wy] of ys[y]) for (const [i, wx] of xs[x]) {
      const p = 4 * (j * source.width + i), w = wx * wy;
      for (let c = 0; c < 3; c++) {
        rgb[c] += w * linear[source.color[p + c]];
        n[c] += w * (source.normal[p + c] - 127.5);
      }
      rough += w * source.roughness[p];
    }
    const p = 4 * (y * width + x), length = Math.hypot(...n);
    for (const key of channels) assert.equal(result[key][p + 3], 255);
    for (let c = 0; c < 3; c++) {
      const expected = Math.round(127.5 + 127.5 * n[c] / length);
      if (Math.abs(result.color[p + c] - srgb(rgb[c] / area)) > 1 ||
          Math.abs(normal[p + c] - expected) > 1 ||
          Math.abs(roughness[p] - Math.round(rough / area)) > 1 || roughness[p + c] !== roughness[p])
        assert.fail(`mip ${k} differs from source area at (${x}, ${y}), channel ${c}`);
    }
    assert(Math.abs(Math.hypot(normal[p] - 127.5, normal[p + 1] - 127.5, normal[p + 2] - 127.5) - 127.5) < .87);
  }
}

test('branch maps use the same filter and leave the full source tile intact', () => {
  const original = structuredClone(tile);
  assert.equal(barkMip(tile), tile);
  for (const k of [1, 2, 3]) {
    const level = barkMip(tile, k);
    checkArea({...original, width: tile.size, height: tile.size},
      {...level, width: level.size, height: level.size}, k);
  }
  assert.deepEqual(tile, original);
});

test('black and white stripes average in linear light with an outward normal', () => {
  const stripes = structuredClone(tile);
  for (let i = 0; i < stripes.color.length; i += 4) {
    const high = (i / 4) % 2;
    stripes.color.fill(high * 255, i, i + 3);
    stripes.roughness.fill(high * 255, i, i + 3);
    stripes.normal.set([high ? 204 : 51, high ? 128 : 127, 230, 255], i);
  }
  const {color, roughness, normal} = barkMip(stripes, 3);
  assert.deepEqual([...color.slice(0, 4)], [188, 188, 188, 255]);
  assert.deepEqual([...roughness.slice(0, 4)], [128, 128, 128, 255]);
  assert.deepEqual([...normal.slice(0, 4)], [128, 128, 255, 255]);
});

test('odd stem mips integrate the dated chart including both seam edges and the last row', () => {
  const full = stemSurface(tile, options);
  assert.deepEqual([full.width, full.height], [256, 391]);
  assert.deepEqual(stemSurface(tile, {...options, textureMip: 0}), full);
  for (const textureMip of [1, 2, 3]) {
    const marked = stemSurface(tile, {...options, textureMip});
    checkArea(full, marked, textureMip);
    const clean = stemSurface(tile, {...options, textureMip, history: []});
    const {width, height: rows} = marked;
    const y = Math.floor(seam.height * rows / height);
    for (const key of channels) {
      const changed = i => marked[key].subarray(4 * i, 4 * i + 3).some((v, c) => v !== clean[key][4 * i + c]);
      for (const x of [0, width - 1])
        assert([y - 1, y, y + 1].some(row => changed(row * width + x)), key + ' seam');
      const last = (rows - 1) * width + width / 2;
      assert([last - 1, last, last + 1].some(changed), key + ' last row');
    }
  }
});

test('overlapping marks preserve author order, age and seed without exposing future wounds', () => {
  const at = patch => stemSurface(tile, {...options, textureMip: 2, ...patch});
  const aged = at({});
  const future = {...seam, id: 11, year: 5, turn: .7};
  assert.deepEqual(at({history: [...options.history, future]}), aged);
  assert.notDeepEqual(at({history: [overlap, seam, top]}).color, aged.color);
  assert.notDeepEqual(at({year: 3}).roughness, aged.roughness);
  assert.notDeepEqual(at({seed: 1254}).color, aged.color);
  assert.throws(() => at({history: [top, seam]}), RangeError);
});

test('texture mip must be an integer from zero through three', () => {
  for (const textureMip of [-1, .5, 4, Infinity, NaN, '1', null])
    assert.throws(() => stemSurface(tile, {...options, textureMip}), RangeError);
});
