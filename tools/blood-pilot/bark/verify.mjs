// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {performance} from 'node:perf_hooks';
import {gzipSync} from 'node:zlib';
import {bark} from '../../../assets/procedural/trees/web/bark.mjs';

const [path, count = '0'] = process.argv.slice(2);
const runs = Number(count);
assert(path && Number.isSafeInteger(runs) && runs >= 0, 'usage: node verify.mjs bark.wasm [TIMED_PAIRS]');
const binary = readFileSync(path);
const start = performance.now();
const module = new WebAssembly.Module(binary);
assert.deepEqual(WebAssembly.Module.imports(module), []);
const e = new WebAssembly.Instance(module).exports;
e.__wasm_call_ctors?.();
const loadMs = performance.now() - start;

const channels = ['color', 'normal', 'roughness'];
const sizes = [256, 512, 1024];
const cases = [1253, 42, 17].flatMap(seed => sizes.map(size => [seed, size]));
for (const seed of [0, -1, 2 ** 32, -(2 ** 32 + 1), Number.MAX_SAFE_INTEGER, Number.MIN_SAFE_INTEGER, 1253])
  cases.push([seed, 256]);

// Two padded site grids, eleven lattices and one height per output texel.
const fields = 2 * (22 * 8 + 42 * 20) + 4 * 4 + 8 * 16 + 32 * 32 + 16 * 8 +
  128 * 32 + 256 * 64 + 128 ** 2 + 256 ** 2 + 512 ** 2 + 32 * 4 + 64 * 16;
const prices = sizes.map(size => {
  const cost = e.osage_bark_cost(size);
  const bytes = 12 * size * size, floats = fields + size * size;
  assert.equal(cost, BigInt(bytes) << 32n | BigInt(floats));
  return {size, bytes, floats};
});
const largest = prices.at(-1);
const guard = 16, capacity = largest.bytes + largest.floats * 4 + 3 * guard;
const ptr = e.blood_alloc(capacity, 16) >>> 0;
assert(ptr && !(ptr % 16));
const memory = e.memory.buffer;
const out = ptr + guard;
const scratch = bytes => out + bytes + guard;
const region = new Uint8Array(memory, ptr, capacity);
const untouched = bytes => assert(bytes.every(b => b === 0xff), 'overwrote a guard');

function generate(seed, size) {
  const cost = e.osage_bark_cost(size);
  const bytes = Number(cost >> 32n), floats = Number(cost & 0xffffffffn);
  assert.equal(e.osage_bark(BigInt(seed), size, out, bytes, scratch(bytes), floats), 1);
  assert.equal(e.memory.buffer, memory, 'unexpected Wasm memory growth');
  // Give the caller independent maps that survive the next request.
  const length = bytes / 3;
  const copy = i => new Uint8Array(memory, out + i * length, length).slice();
  return {size, color: copy(0), normal: copy(1), roughness: copy(2)};
}

function verify(seed, size) {
  const {bytes, floats} = prices.find(p => p.size === size);
  region.fill(0xff);
  new Uint8Array(memory, out, bytes).fill(0xa5);
  const tile = generate(seed, size);
  untouched(new Uint8Array(memory, ptr, guard));
  untouched(new Uint8Array(memory, out + bytes, guard));
  untouched(new Uint8Array(memory, scratch(bytes) + 4 * floats, guard));
  const reference = bark('oak', seed, size);
  for (const name of channels) {
    const actual = tile[name], expected = reference[name];
    assert.equal(actual.length, expected.length);
    if (Buffer.compare(actual, expected) !== 0) {
      const i = actual.findIndex((value, j) => value !== expected[j]);
      throw Error(JSON.stringify({seed, size, name, byte: i, x: (i >> 2) % size,
        y: Math.floor(i / (4 * size)), component: 'RGBA'[i % 4], wasm: actual[i], js: expected[i]}));
    }
  }
  return bytes;
}

function rejection() {
  const {size, bytes, floats} = prices[0];
  region.fill(0xff);
  const reject = (seed, side, n, f) =>
    assert.equal(e.osage_bark(seed, side, out, n, scratch(bytes), f), 0);
  for (const bad of [0, 255, 257, 2048, -1]) {
    assert.equal(e.osage_bark_cost(bad), 0n);
    reject(1253n, bad, bytes, floats);
  }
  reject(1n << 53n, size, bytes, floats);
  reject(-(1n << 53n), size, bytes, floats);
  reject(1253n, size, bytes - 1, floats);
  reject(1253n, size, bytes, floats - 1);
  untouched(region);
}

// The parity corpus warms both implementations. Alternate pair order
// and include the Wasm quote, call and copy into JS-owned arrays.
function time(fn, size) {
  const t = performance.now();
  const tile = fn(1253, size);
  const elapsed = performance.now() - t;
  assert.equal(tile.normal.length, size * size * 4);
  return elapsed;
}

try {
  rejection();
  const comparedBytes = cases.reduce((sum, args) => sum + verify(...args), 0);
  const pairedMs = [];
  for (let run = 0; run < runs; run++) for (const size of sizes) {
    const pair = {size};
    for (const name of run % 2 ? ['wasm', 'js'] : ['js', 'wasm'])
      pair[name] = time(name === 'js' ? bark.bind(null, 'oak') : generate, size);
    pairedMs.push(pair);
  }
  console.log(JSON.stringify({runtime: process.version, cases: cases.length, comparedBytes, prices,
    wasmBytes: binary.length, gzip: gzipSync(binary).length, loadMs, capacity,
    memory: memory.byteLength, pairedMs}));
} finally {
  e.blood_free(ptr, capacity);
}
