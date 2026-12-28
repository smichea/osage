// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// Reproduce a native Rust corpus through a self-contained Wasm module.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {performance} from 'node:perf_hooks';
import {gzipSync} from 'node:zlib';

const [wasm, dir, count = '9'] = process.argv.slice(2);
const runs = Number(count);
assert(wasm && dir && Number.isSafeInteger(runs) && runs > 0, 'usage: node wasm.mjs oak.wasm DIR [RUNS]');
const cases = readFileSync(join(dir, 'manifest.tsv'), 'utf8').trim().split('\n').slice(1).map(row => {
  const [seed, level, vertices, indices, bytes] = row.split('\t').map(Number);
  assert.equal(bytes, 48 * vertices + 4 * indices);
  return {seed: BigInt(seed), level, vertices, indices, bytes};
});
assert.equal(cases.length, 66 * 6);
const seeds = [...Array(64).keys(), 1253, 0xffffffff];
cases.forEach(({seed, level, vertices, indices}, i) => {
  assert.equal(seed, BigInt(seeds[Math.floor(i / 6)]));
  assert.equal(level, i % 6);
  assert(Number.isSafeInteger(vertices) && vertices > 0);
  assert(Number.isSafeInteger(indices) && indices > 0 && indices % 3 === 0);
});
const binary = readFileSync(wasm);
const start = performance.now();
const mod = new WebAssembly.Module(binary);
assert.deepEqual(WebAssembly.Module.imports(mod), []);
const e = new WebAssembly.Instance(mod).exports;
e.__wasm_call_ctors?.();
const loadMs = performance.now() - start;
const child = (s, d, i) => BigInt.asUintN(64, e.osage_child(s, d, i));
const branch = child(0x0123456789abcdefn, 1, 7);
const leaf = child(branch, 2, 127);
assert.equal(branch, 0x55f147f98f47dd30n);
assert.equal(leaf, 0x3715a55e80a65f50n);
assert.equal(child(leaf, 3, 0), 0x67ed5c61efb75b99n);
assert.equal(child(0n, 0, 0), 0x48218226ff3cd4bfn);
assert.equal(child(-1n, -1, -1), 0x4650bc0eb3312e23n);

// Reuse one aligned span. Its first part is interleaved vertices,
// followed by the index list for the current request.
const capacity = Math.max(...cases.map(c => c.bytes)) + 16;
const ptr = e.blood_alloc(capacity, 16) >>> 0;
assert(ptr && !(ptr % 16));
const generate = (seed, level, nv, ni) =>
  e.osage_leaf(seed, level, ptr, nv * 12, ptr + nv * 48, ni);
function planar(c, shorten = -1) {
  const {seed, level, vertices: n, indices} = c;
  const lengths = [3 * n, 3 * n, 2 * n, 4 * n, indices];
  if (shorten >= 0) lengths[shorten]--;
  return e.osage_bevy(seed, level, ptr, lengths[0], ptr + 12*n, lengths[1],
    ptr + 24*n, lengths[2], ptr + 32*n, lengths[3], ptr + 48*n, lengths[4]);
}
function verify(c) {
  const {seed, level, vertices, indices, bytes} = c;
  const path = join(dir, seed + '-' + level + '.bin');
  assert.equal(e.osage_cost(seed, level), BigInt(vertices) << 32n | BigInt(indices), path);
  new Uint8Array(e.memory.buffer, ptr, bytes + 16).fill(0xa5);
  assert.equal(generate(seed, level, vertices, indices), 1);
  const actual = Buffer.from(e.memory.buffer, ptr, bytes);
  const rust = readFileSync(path);
  if (!actual.equals(rust)) {
    const offset = actual.findIndex((value, i) => value !== rust[i]);
    throw Error(path + ' first differing byte ' + offset + ', actual length ' + bytes + ', expected ' + rust.length);
  }
  assert(Buffer.from(e.memory.buffer, ptr + bytes, 16).every(b => b === 0xa5));
  new Uint8Array(e.memory.buffer, ptr, bytes + 16).fill(0xa5);
  assert.equal(planar(c), 1);
  const words = new Uint32Array(e.memory.buffer, ptr, 12 * vertices);
  let base = 0;
  for (const width of [3, 3, 2, 4]) {
    for (let i = 0; i < vertices; i++) {
      for (let j = 0; j < width; j++) {
        const offset = (12 * i + base + j) * 4;
        if (words[vertices * base + i * width + j] !== rust.readUInt32LE(offset))
          throw Error(path + ' planar mismatch at reference byte ' + offset);
      }
    }
    base += width;
  }
  assert(Buffer.from(e.memory.buffer, ptr + 48 * vertices, 4 * indices)
    .equals(rust.subarray(48 * vertices)), path + ' planar indices');
  assert(Buffer.from(e.memory.buffer, ptr + bytes, 16).every(b => b === 0xa5));
}
try {
  const {seed, vertices, indices} = cases[0];
  const saved = new Uint8Array(e.memory.buffer, ptr, capacity);
  saved.fill(0x5a);
  for (const bad of [6, 255, -1]) {
    assert.equal(e.osage_cost(seed, bad), 0n);
    assert.equal(generate(seed, bad, vertices, indices), 0);
  }
  assert.equal(generate(seed, 0, vertices - 1, indices), 0);
  assert.equal(generate(seed, 0, vertices, indices - 1), 0);
  for (let i = 0; i < 5; i++) assert.equal(planar(cases[0], i), 0);
  assert(saved.every(b => b === 0x5a));
  cases.forEach(verify);
  const memory = e.memory.buffer.byteLength;
  const timings = [];
  for (let run = 0; run <= runs; run++) {
    const begin = performance.now();
    for (const c of cases) {
      const price = e.osage_cost(c.seed, c.level);
      if (generate(c.seed, c.level, Number(price >> 32n), Number(price & 0xffffffffn)) !== 1)
        throw Error('failed timed generation');
    }
    const elapsed = performance.now() - begin;
    if (run) timings.push(elapsed);
  }
  assert.equal(e.memory.buffer.byteLength, memory);
  console.log(JSON.stringify({runtime: process.version, meshes: cases.length, layouts: 2, bytesPerLayout:
    cases.reduce((n, c) => n + c.bytes, 0), wasmBytes: binary.length, gzip: gzipSync(binary).length,
    loadMs, capacity, memory, quoteAndGenerateMs: timings}));
} finally {
  e.blood_free(ptr, capacity);
}
