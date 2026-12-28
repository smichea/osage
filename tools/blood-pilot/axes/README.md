<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Oak axes across the native Blood boundary

The [pilot](../../../research/21-blood.md) compares a direct Blood path
lookup with [Rust Oak v1](../../../assets/procedural/oak/src/oak.rs).
The Rust host walks each tree with `Oak::visit`, cross-checks each
`Oak::branch`, and compares Blood with the real `OakBranch` methods.
This tests centres, radii, attachment parameters, seeds, branch and leaf
counts, and triangle costs. Tube vertices and leaf poses are outside
the comparison.

## Reproduce

From the repository root, use the local Blood 0.0.25 runner that mounts
`tools/blood-pilot` at `/source` and `bench/out/blood-pilot/build` at
`/work`. It runs without a network. The build reuses the leaf pilot's
lineage and Dice code. Removing the export attribute lets the helper
run inside the branch generator.

```sh
bench/out/blood-pilot/run bash -euc '
mkdir -p axes
cd axes
cp /source/axes/*.blood .
sed "s/^namespace oak$/namespace axes/; /^@export/d" /source/oak/lineage.blood > lineage.blood
sed "s/^namespace oak$/namespace axes/" /source/oak/dice.blood > dice.blood
blood check
BLOOD_NO_VERDICT_CACHE=1 blood test
blood build axes --release --emit cdylib --emit-header ../axes.h -o ../libaxes.so
'
bash tools/blood-pilot/reference.sh axes --shared-trig
bash tools/blood-pilot/reference.sh axes
```

The last command intentionally reports failure whenever native Blood
differs by even one bit. Both commands measure both variants. Each applies
the exact comparison to its selected output. The host builds offline.
Set `OSAGE_BEVY_RLIB` to an existing compatible release Bevy 3D library
to reuse it. Only load a library built from trusted local sources.

## What the two passes establish

The first call computes each fork with Blood's `std.f32.sin_cos`. It
records two triples per fork, each containing an angle and its sine
and cosine. The second call receives the same angles with each pair
computed by Rust's `f32::sin_cos`. Blood starts again at the seed,
verifies each angle bit for bit and consumes the pair. All vector
arithmetic and sampling remain in Blood. At most 18 floats cross in
the trace per direction, or 72 bytes. Two calls and the host's maths
are required for this diagnostic. It does not measure performance.

For each tree the host tests 297 axes carrying 2,160 leaves. Each level
from 0 to 3 samples every ring plus five clamping probes including NaN
and infinities. Counts include samples repeated at multiple levels.
The host checks that all 296 branch bases still meet their parent rings.
It also tests five invalid addresses, two invalid levels, insufficient
sample storage and six one-bit angle corruptions. A refusal must leave
the descriptor and sample output untouched.

## Results on 28 December 2026

Linux x86-64, Rust 1.99.0 optimised, Bevy 0.20.1. All three Blood tests
passed with the verdict cache disabled. Both variants matched every
address, count, attachment, cost and radius. Each tree had 48,588 centre
samples.

| Seed | Native axes with differences | Native centres differing | Maximum distance (µm) | Shared centres differing |
|---|---:|---:|---:|---:|
| 1253 | 53 | 6,566 | 0.9640 | 0 |
| 0 | 16 | 1,168 | 0.4771 | 0 |
| 123 | 24 | 1,786 | 0.9830 | 0 |
| 18446744073709551615 | 15 | 764 | 0.5463 | 0 |

Native Blood differed on 10,284 of 194,352 centres. The first difference
was seed 1253, path `[0, 0, 1]`, detail 0, parameter 0.3. The Z word
was `3d52890e` in Rust and `3d52890f` in Blood. Counting each fork once,
72 of 4,736 sine or cosine values differed by at most 5.961 × 10⁻⁸.
Sharing the trigonometric pairs eliminated every observed difference.
Native Blood alone therefore fails the exact replacement criterion on
this host. This experiment makes no claim about other maths libraries,
WebAssembly or rendering.
