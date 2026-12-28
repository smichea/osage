<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Native Blood batches for nested procedural surfaces

This [experiment](../../../research/21-blood.md#native-batch-trial-plan-before-implementation)
uses the OakLeaf v1 asset to test a renderer-facing idea. Keep the
finest **requested** vertices per object and share the index patterns
that address them. The generic requirement is a stable correspondence
between material coordinates as detail changes. This implementation
specialises that correspondence to the leaf grid.

## Run the standalone module

Prepare the [offline compiler launcher](../README.md#prepare-the-offline-launcher)
once, then run the following commands from the repository root.

```sh
bash tools/blood-pilot/batch/build.sh
bench/out/blood-pilot/build/blood-batch bench one compact
bench/out/blood-pilot/build/blood-batch bench all compact
```

[build.sh](build.sh) stages only Blood sources. The v1 [random stream](../oak/dice.blood)
and [profile and topology](../oak/recipe.blood) use the local batch namespace.
No FFI, Rust, Bevy or Python participates in generation. Output contains six
decimal integers per benchmark call in the following order.

| Field | Unit |
|---|---|
| Time | ns for the third batch after two warm passes |
| Vertices | resident vertices written |
| Indices | resident u32 index elements written |
| Evaluations | surface samples computed |
| Allocations | Blood heap allocation counter delta during the timed call |
| Copies | Blood runtime buffer-copy counter delta during the timed call |

The counters exclude initial allocation. Explicit individual stores and
the gather loop still move data when the runtime copy counter reads zero.
Only use `dump` with redirection or the verification scripts. It emits
binary little-endian data to stdout.

## Generate a custom batch

Pass decimal pairs of unsigned 64-bit seed and mask. In the example
below the first seed requests levels 0 and 3. The second asks for 5.
The caller already knows the request order and derives the number of
descriptors from the total number of set bits in all masks.

```sh
out=bench/out/blood-pilot
"$out/build/blood-batch" generate 1253 9 42 32 > "$out/custom.bin"
```

This emits three pages and two vertex ranges in the compact format below.
The binary stream is a local pilot format. It carries no file header,
asset version or seed metadata. Keep it with its ordered inputs. Zero,
unknown level bits and incomplete requests fail before writing output.
The command budgets each input for the largest profile compatible with
its mask. Hosts with a fixed memory ceiling can use the bank API instead.
Use trusted, bounded inputs.

## API and selection

[reserve](plan.blood) allocates the bank once. Give it the maximum number
of requests, stored vertices and index elements. Each [generate](surface.blood)
call accepts requests, the reusable bank, a layout and a vectorisation flag.
One request contains the identity's seed and a nonzero six-bit detail mask.
For example, 9 asks for levels 0 and 3. The planner emits descriptors in
input order and ascending level order. Only requested pages exist. A bad
mask or insufficient capacity returns None, invalidates the descriptor
list and leaves both geometry buffers unchanged. Read only the active
spans after success. All views expire on reuse.

| CLI mode | Layout | Evaluation |
|---|---|---|
| direct | Independent | Scalar per level |
| reuse | Gather | Scalar on the finest, copy other levels |
| vector | Independent | Eight-wide where possible |
| simd | Gather | Eight-wide on the finest, copy other levels |
| compact | Indexed | Eight-wide on the finest, keep one vertex range |

[lanes.blood](lanes.blood) operates within a single half-row. It uses
eight binary32 lanes and ordinary division and square root. Short rows,
the midrib and tips use the scalar expression. Each page refers to twelve
planes containing position XYZ, normal XYZ, UV and tangent XYZW. The
shared topology key is (intervals, highest requested level, drawn level).
Index values are local to the source grid. Rebuild the pattern table
for every batch. No hidden persistent mesh cache is timed.

The command-line driver supplies three reproducible workloads over 66
seeds. `one` rotates the single requested level by seed rank, `all`
asks for the six levels, and `sparse` cycles through masks 1–63.
Together they cover all nonempty masks. They do not model a measured
distribution of requests from a game.

## Reproduce the comparison

Use the known compatible local Bevy artifact for the independent Rust
dump or leave the variable unset for an offline Cargo build as in the
[parent instructions](../README.md). Select valid CPU numbers for this
host. The recorded Linux machine lists CPUs 0–3 as performance cores and
4–11 as efficiency cores. Pinning does not reserve a core exclusively.

```sh
set -e
dir=tools/blood-pilot/batch
out=bench/out/blood-pilot
export OSAGE_BEVY_RLIB="$PWD/target/release/deps/libbevy-6b8a7f1f7cb5c6f7.rlib"
bash tools/blood-pilot/reference.sh dump "$out/rust-data"
bash "$dir/build.sh"
bash "$dir/control.sh"
for cpu in 2 6; do
  python3 -B "$dir/compact.py" --cpu "$cpu" --runs 16 > "$out/compact-$cpu.json"
done
for cpu in 2 6; do
  python3 -B "$dir/compare.py" --cpu "$cpu" --runs 12 > "$out/expanded-$cpu.json"
done
```

Without `--runs`, both scripts only verify their respective layouts.
[compare.py](compare.py) checks whole ordered meshes, twelve f32 words
per vertex followed by local u32 indices. [compact.py](compact.py) reads
one four-u32 descriptor per logical page (base vertex, source vertex
count, first index, index count), then the interleaved finest vertices
in request order, then the physical indices. It builds an independent
mapping from the production reference's full vertex bytes and checks
each remapped triangle in order, including winding. It rejects missing,
duplicate or overlapping index spans.

The [Rust timing control](rust.rs) is a standalone implementation with
the same output capacities, one profile per request and matching sharing
modes. Rust uses opt-level 3, x86-64-v3 and checked integer overflow.
Blood uses the release compiler on the same target. Blood has explicit
vector operations. Rust relies on compiler vectorisation. A fresh process
runs each variant, warming it twice before one measured call. Order rotates
within each set of paired rounds. Process startup, initial storage, binary
encoding and comparison are outside the timed interval. The JSON includes
every order, result, paired ratio, median and inclusive quartiles. Consult
the [local results](../../../research/21-blood.md#native-batch-results)
for measured limits and costs.
