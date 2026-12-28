<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Oak bark in Blood

28 December 2026. A [language trial](../../../research/21-blood.md) on one
periodic square metre before the stem receives its history. The reference
is the live [oak recipe](../../../assets/procedural/trees/web/bark.mjs)
with the [web tile generator](../../../crates/osage-procedural/web/bark.mjs).
The client and the asset remain unchanged.

## Reproduce from the repository root

Use the prepared, network-isolated Blood 0.0.25 wrapper under `bench/out`.
It maps the pilot sources read-only at `/source` and the local build
directory at `/work`. The wrapper and binary are local build products.

```sh
bench/out/blood-pilot/run bash -euc '
  mkdir -p bark
  cd bark
  cp /source/bark/*.blood .
  blood check
  blood test
  blood lint
  blood build bark --release --emit cdylib --target wasm32-unknown-unknown -o ../bark.wasm
'
nice -n 10 node tools/blood-pilot/bark/verify.mjs bench/out/blood-pilot/build/bark.wasm 4
```

Omit the last argument to run correctness checks alone. The optional
integer counts timed pairs per size after verification. The JSON reports
each pair in execution order. Each pair calls the original JS generator
once and Wasm once with seed 1253. Every other pair reverses the order.
The Wasm time includes the size query, generation and three copies into
independent JS-owned arrays. It reuses the initial scratch and output
allocation. Module compilation, instantiation and constructors are timed
separately as `loadMs`. That excludes disk I/O, allocation and first use.

## Boundary and precision

* `osage_bark_cost(side)` returns a 64-bit quote with output bytes in
  the high word and scratch **float count** in the low word. Unsupported
  sizes return zero.
* `osage_bark(seed, side, out, bytes, scratch, floats)` takes a JS safe
  integer encoded as a two's-complement 64-bit BigInt. The caller must
  provide two valid, aligned, disjoint Wasm spans. Success returns one.
  An unsupported size, seed outside the JS safe range or insufficient
  capacity returns zero before writes. The output holds three consecutive
  RGBA8 planes in colour, tangent normal and roughness order.
* [Blood fields](fields.blood) fold the seed, wrap the 32-bit mixer,
  pad both site grids and evaluate periodic cubic interpolation.
  [Oak furrows](furrows.blood) prepare all eleven noise grids and
  combine the layers. [Tile encoding](tile.blood) writes colour,
  roughness, millimetre heights and normals from periodic central
  differences. The field values and heights round to binary32 at the
  same boundaries as JS typed arrays. Arithmetic between those stores
  uses binary64. No host-generated field or Wasm import is required.

## Evidence

The [verifier](verify.mjs) compares all bytes including alpha. It tries
seeds 1253, 42 and 17 at every supported size, then 0, −1, 2³²,
−(2³² + 1), both JS safe integer limits and 1253 again at 256².
It checks the quote, guards both spans, rejects short capacities and
invalid inputs, and checks reuse without growing memory. A mismatch
reports the seed, side, map, offset, pixel, component and both bytes.

| Side | Output bytes | Scratch floats | Combined bytes |
|---:|---:|---:|---:|
| 256 | 786,432 | 434,560 | 2,524,672 |
| 512 | 3,145,728 | 631,168 | 5,670,400 |
| 1024 | 12,582,912 | 1,417,600 | 18,253,312 |

Scratch holds 369,024 field values and one height per texel. The verifier
reserves the largest case once with 48 extra guard bytes. Linear memory
also covers the runtime and page rounding. The returned JS copies live
outside that memory. These counts do not measure peak process memory.

### Results on 28 December 2026

Blood 0.0.25 passed the check, three tests and the release build with
zero lint findings. Node 26.12.0 compared **55,050,240 bytes across 16
requests** with zero differences. The module had zero imports, occupied
12,900 bytes (5,715 gzip) and took 3.45 ms to compile and instantiate
including constructors in this run. Linear memory stayed at 19,333,120
bytes after allocation.

Four warm pairs per size in the final run gave the following timings.
Compute each ratio within its pair before taking the median.

| Side | Median JS ms | Median Wasm with copies ms | Median Wasm / JS | Ratio range |
|---:|---:|---:|---:|---:|
| 256 | 146.4 | 108.7 | 0.779 | 0.634–0.872 |
| 512 | 440.1 | 420.9 | 0.964 | 0.872–0.986 |
| 1024 | 2,168.0 | 1,945.4 | 0.899 | 0.576–1.031 |

This short run supports parity on the corpus. One 1024² pair favoured JS.
The spread, preallocated workspace and single timing seed limit the speed
comparison. Even 256² took over 90 ms for every timed call in this run.
Keep generation outside the interactive frame. The trial excludes GPU
upload, filtering of dated wounds, other species and browser frame pacing.
