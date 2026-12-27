// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import {derive} from './arbor.mjs';

const clamp = t => Math.max(0, Math.min(1, t));
const mix = (a, b, t) => Math.round(a + (b - a) * t);

// One full turn around the bole. V is absolute height / tree height.
// A smooth, periodic coordinate warp varies the repeated source pattern.
// Use separate buffers so other parts can share the pristine tile.
export function stemSurface(tile, {seed, height, radiusAt, history = [], year = 0, closure = .1, foot = 0}) {
  const width = tile.size;
  if (![256, 512, 1024].includes(width) || !Number.isFinite(height) || height < 2 || height > 50 ||
      ![closure, foot].every(v => Number.isFinite(v) && v >= 0 && v <= 1) ||
      typeof radiusAt !== 'function' ||
      !Number.isFinite(year) || !Array.isArray(history) || history.length > 256)
    throw new RangeError('Bad stem dimensions or history');
  function circumferenceAt(y) {
    const r = radiusAt(y);
    if (!Number.isFinite(r) || r <= 0) throw new RangeError('Invalid trunk radius');
    return 2 * Math.PI * r;
  }
  const rows = Math.min(4096, Math.ceil(height * width / 2));
  const result = {width, height: rows};
  const channels = ['color', 'normal', 'roughness'];
  const original = [], target = [];
  for (const key of channels) {
    original.push(new Uint32Array(tile[key].buffer, tile[key].byteOffset, width * width));
    result[key] = new Uint8Array(width * rows * 4);
    target.push(new Uint32Array(result[key].buffer));
  }
  const times = Math.max(1, Math.round(circumferenceAt(1.3)));
  const phase = derive(seed, 21) / 4294967296 * 6.28;
  const warp = new Float32Array(width);
  for (let x = 0; x < width; x++) {
    const a = 2 * Math.PI * (x + .5) / width;
    warp[x] = .035 * Math.sin(3 * a + phase) + .015 * Math.cos(7 * a);
  }
  for (let y = 0; y < rows; y++) {
    const h = (y + .5) * height / rows;
    const shift = Math.round(width * (.064 * Math.sin(1.71 * h + phase) + .11 * h));
    const skew = Math.sin(h * 2.4 + phase);
    for (let x = 0; x < width; x++) {
      const col = (times * x + shift) & (width - 1);
      const row = Math.floor(width * (h + skew * warp[x])) & (width - 1);
      const src = row * width + col, dest = y * width + x;
      for (let i = 0; i < 3; i++) target[i][dest] = original[i][src];
      if (foot && h < 1.4) {
        const a = x * 2 * Math.PI / width;
        const split = Math.sin(9 * a + phase + .6 * h) + .56 * Math.cos(19 * a - 3 * h) +
          .12 * Math.sin(53 * a + 9 * h);
        const t = foot * clamp((.5 - h + .42 * split + .32 * (1 - result.color[dest*4]/255)) * 4);
        for (let i = 0; i < 3; i++) result.color[dest*4+i] *= 1 - t;
      }
    }
  }

  const seen = new Set();
  let last = -Infinity;
  for (const event of history) {
    if (!event || event.kind !== 'wound' || !Number.isSafeInteger(event.id) || seen.has(event.id) ||
        !Number.isFinite(event.year) || event.year < last ||
        !(Number.isFinite(event.turn) && event.turn >= 0 && event.turn < 1) ||
        !(Number.isFinite(event.height) && event.height > 0 && event.height < height) ||
        ![event.length, event.width].every(n => Number.isFinite(n) && n > 0 && n <= 2))
      throw new RangeError('Invalid dated surface event');
    seen.add(event.id);
    last = event.year;
    if (year < last) continue;
    const age = year - last, close = Math.min(.93, age * closure);
    const circumference = circumferenceAt(event.height);
    const key = derive(seed, event.id);
    const phase = key / 4294967296 * 6.28;
    const half = event.length * .69;
    const bottom = Math.max(0, Math.floor((event.height - half) * rows / height));
    const top = Math.min(rows, Math.ceil((event.height + half) * rows / height));
    for (let y = bottom; y < top; y++) {
      const v = ((y + .5) * height / rows - event.height) * 2 / event.length;
      const shift = Math.sin(v * 4 + phase) * .1 + .045 * Math.sin(v * 13);
      for (let x = 0; x < width; x++) {
        const turn = (x + .5) / width - event.turn;
        const u = (turn - Math.round(turn)) * circumference * 2 / event.width;
        if (Math.abs(u) > 1.4) continue;
        const bias = .04 * Math.sin(33 * v + phase) + .023 * Math.cos(45 * u + 16 * v);
        const dx = (u + shift) / (1 - .86 * close), dy = v / (1 - .16 * close);
        const d = Math.hypot(dx, dy) + bias;
        if (d >= 1.18) continue;
        const a = clamp((1.18 - d) * 7), lip = Math.exp(-(((d - .92) * 9) ** 2));
        const grain = 12 * Math.sin(37 * u + 2 * v) + 10 * Math.sin(96 * u + 6 * v + phase);
        const tone = grain + 27 * lip - 52 * close - 56 * Math.exp(-(((d - .78) * 16) ** 2));
        const k = 4 * (y * width + x);
        const slope = 1.9 * lip * Math.tanh((d - .94) * 23) + .11 * Math.sin(u * 53);
        const nx = slope * dx, ny = slope * dy * event.width / event.length;
        const norm = 127 / Math.hypot(nx, ny, 1);
        for (let i = 0; i < 3; i++) {
          const wood = [201, 140, 80][i] + tone;
          const value = 128 + [nx, ny, 1][i] * norm;
          result.color[k+i] = mix(result.color[k+i], Math.max(0, Math.min(255, wood)), a);
          result.normal[k+i] = mix(result.normal[k+i], value, a);
          result.roughness[k+i] = mix(result.roughness[k+i], 136 + close * 78, a);
        }
      }
    }
  }
  return result;
}
