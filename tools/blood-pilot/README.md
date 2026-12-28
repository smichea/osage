<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Reproducing the oak pilot

28 December 2026. This implements the [four comparisons](../../research/21-blood.md)
on Linux x86-64. The last check requires bit-for-bit agreement between
independently evaluated branch centres. **The recorded run exits 1** at
that step. The earlier checks include a diagnostic with shared sine and
cosine values that helps explain the difference.

## Prepare the offline launcher

Run the commands from the repository root. The [launcher](run) assumes
an x86-64 GNU/Linux system with a merged `/usr`, Bubblewrap with user
namespaces, Bash, GNU core utilities, a native compiler and linker, and
an installed Rust toolchain with the bundled `gcc-ld/wasm-ld` shim.
The host checks use Python 3, Node.js and Rust edition 2024. The recorded
environment used Rust 1.99.0, Bevy 0.20.1 and Node 26.12.0. Use the
workspace's locked dependencies from the local Cargo cache or supply a
compatible release Bevy library as described below.

The [Blood 0.0.25](https://github.com/anomalyco/blood/releases/tag/v0.0.25)
Linux archive is an external prerequisite. With the already available
archive at the path below, verify the digest before extracting into a
fresh toolchain directory. The archive has `blood` at its root.

```sh
(
  set -eu
  cache="$HOME/.cache/osage/blood-pilot/0.0.25"
  archive="$cache/blood-0.0.25-linux-x86_64.tar.gz"
  digest=0c5e90877eda2a174500dbe02f37b35b0c5e771a7e60919b3eb42cb517fd7e84
  printf '%s  %s\n' "$digest" "$archive" | sha256sum --check
  if [ ! -d "$cache/toolchain" ]; then
    mkdir "$cache/toolchain"
    tar -xzf "$archive" -C "$cache/toolchain"
  fi
  test -x "$cache/toolchain/blood"
  mkdir -p "$cache/home" bench/out/blood-pilot/build
  install -m 755 tools/blood-pilot/run bench/out/blood-pilot/run
  bench/out/blood-pilot/run blood -V
)
```

The digest covers the archive. An existing extraction is reused as-is.
The installed launcher resolves paths from its location under `bench/out`.
It removes network access, clears the environment and mounts the toolchain,
Rust sysroot and pilot sources read-only. Blood can write to a private
home, temporary storage and `bench/out/blood-pilot/build` as `/work`.
The host comparators run outside Bubblewrap and load native libraries
into their own processes. Use trusted sources and build products only.

## Run the four comparisons

```sh
nice -n 10 bash tools/blood-pilot/check.sh
```

For a warm build, the following example uses the local Bevy 3D artifact
from this checkout. Replace its hash on a different build. Keep the
other dependencies in the same directory and use the matching `rustc`.
With the variable unset, [reference.sh](reference.sh) asks Cargo for
the release artifact with `--locked --offline` in a separate target directory.

```sh
export OSAGE_BEVY_RLIB="$PWD/target/release/deps/libbevy-6b8a7f1f7cb5c6f7.rlib"
nice -n 10 bash tools/blood-pilot/check.sh
```

[check.sh](check.sh) builds the guests locally and stops on the first
failed command. It reuses fixed output paths, so run one check at a time.

1. **Leaves.** Run the Rust geometry tests, then [dump the real Rust
   meshes](reference.rs) to `bench/out/blood-pilot/rust-data`. Compare
   the [native](native.py) and [Wasm](wasm.mjs) builds of the [same
   Blood source](oak/mesh.blood) against all 396 meshes. Check lineage,
   rejected requests and buffer bounds. Each comparison covers 39,872,448
   bytes. Time standalone passes and the same-process comparison below.
2. **[Bark](bark/README.md).** Compare all three RGBA8 maps against the
   JS asset, including negative seeds and repeated calls. The default
   check covers 16 requests and 55,050,240 bytes. The separate recipe
   note includes the optional timing command.
3. **[History](life/README.md).** Run the existing [native comparison](life/compare.sh)
   of the guest transition against Rust, including receipts and refusals.
   The recorded corpus has 25,840 requests. Rust retains the journal.
4. **[Axes](axes/README.md).** Share the leaf lineage helper in the staged
   package. First require agreement with Rust's trigonometric pairs.
   Finally require exact centres with Blood's own trigonometry. The
   [strict check](axes/check.rs) found 10,284 differing centres out of
   194,352 on the recorded host, versus zero with shared pairs. Its
   `FAIL: native Blood centres differ from Rust` message distinguishes
   this failure from earlier build or comparison errors. The script
   propagates the actual status even if another toolchain matches.

## Repeat just the 30-round comparison

After building `liboak.so`, use the same Bevy setting as above.

```sh
nice -n 10 bash tools/blood-pilot/reference.sh compare 30 > bench/out/blood-pilot/leaf-30.tsv
```

The [bridge](bridge.rs) first checks equality of each Bevy mesh produced
by Rust, interleaved Blood output split by the host, and Blood writing
directly into the final vectors. After two warmups it cycles through all
six execution orders five times. Each row gives the order and three
durations in nanoseconds for the whole corpus. Compute ratios within
each round before summarising them. Python and Node timings above use
different host boundaries and buffers. These CPU checks exclude drawing,
GPU transfers and frame pacing.

## Rendering without the Bevy runtime

The separate [Pinewood frame control](frame/README.md) consumes a snapshot
of real Kart geometry. It has its own build command and does not depend on
a successful branch comparison.

## Standalone generator

[The native batch module](batch/README.md) builds a Blood executable.
It owns the request plan, SIMD evaluation and reusable storage. A separate
Rust executable is needed only for a matched timing comparison. The
indexed mode lets several details use the same positions and material
frames without expanding them into separate meshes.

## Check the integrated Rust path

The [D-1272 results](../../research/21-blood.md#rust-integration-in-osage)
use only Rust and the cached Bevy dependencies. Keep a pre-change
reference in its own directory. To reconstruct the input on a fresh
checkout use the command inside the conditional below. The digest check
guards against both implementations changing in the same way.

```sh
set -eo pipefail
dir=tools/blood-pilot
out=bench/out/blood-pilot
ref="$out/rust-data"
export OSAGE_BEVY_RLIB="$PWD/target/release/deps/libbevy-6b8a7f1f7cb5c6f7.rlib"
if [ ! -f "$ref/manifest.tsv" ]; then bash "$dir/reference.sh" dump "$ref"; fi
digest=$(tail -n +2 "$ref/manifest.tsv" | while read -r seed level rest; do
  cat "$ref/$seed-$level.bin"
done | sha256sum)
test "${digest%% *}" = f3808a7db7b2140cfe67025bbad45e1965144c8b03a7496ec1a1aab5452c70c4
bash "$dir/indexed.sh" check "$ref"
for cpu in 2 6; do
  taskset -c "$cpu" "$out/indexed/indexed" bench "$ref" 30 > "$out/indexed-$cpu.tsv"
done
```

See the earlier instructions for selecting a different compatible release
library or using Cargo offline. Choose logical CPUs available on your
machine. The reported byte counts cover the CPU payload, including one
16-byte descriptor per selection on the indexed path.
