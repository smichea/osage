<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Oak history across a native boundary

This [Blood pilot](../../../research/21-blood.md) tests a single transition
of the [v1 oak](../../../assets/procedural/oak/src/history.rs). Rust owns the
seed, revision, clock, [journal and forks](../../../crates/osage-run/src/lib.rs).
Blood receives one synthetic request and a summary of the individual so far.
The guest declares no capabilities and performs no I/O.

## Reproduce

From the repository root on Linux, use the prepared Blood v0.0.25 wrapper
at `bench/out/blood-pilot/run` and an edition 2024 Rust compiler.
The wrapper mounts `tools/blood-pilot` read-only at `/source` and
`bench/out/blood-pilot/build` at `/work`.

```sh
bash tools/blood-pilot/life/compare.sh
```

The script checks and tests Blood, builds `liblife.so` and `life.h`, then
uses `rustc` directly for the local run crate, the oak with only its
`history` feature, its tests and the comparator. It needs no dependency
downloads. The comparator loads trusted native code into its own process.

## What matched

On 28 December 2026 both Blood tests and all three Rust history tests passed.
[The comparator](compare.rs) matched **25,840 requests** against Rust
`Model::apply`. For each of 11,074 successes it checked the stamp, full
receipt and support for every one of the 296 non-root paths through Rust
`State::supports`. For all 14,766 refusals it checked the cause and required
every guest word to remain unchanged. It also checked the runtime trap
record on every call.

- Explore every accepted prefix up to five changes from a set of 16 requests
  at successive phases of one tick. Cover growth, dormancy, waking, death,
  cutting standing wood after death and fruit transitions.
- Cut each possible axis in a fresh tree with a ripe fruit beneath the cut.
  Traverse all 2,160 flowering sites on one other tree, retry a stale harvest
  at the same stamp with the correct cycle, then cut twigs before their parents.
- Replay both a two-season history and an early harvest fork from Rust.
  Check invalid paths, backwards and duplicate stamps, and maximum tick
  and phase values separately.

## Contract and limits

[The guest](transition.blood) takes disjoint, synchronous slices with
lengths in elements. Rust supplies an exclusive buffer of 15 `u64` words
(120 bytes), either zeroed or from the previous successful step. The path
is read-only. No pointer survives the call.

| Words, inclusive | Meaning |
| --- | --- |
| 0–1 | Last accepted tick and phase plus one. Zero in word 1 means no stamp yet. |
| 2–3 | Stage (growing 0, dormant 1, dead 2) and growth count |
| 4–5 | Fruit (absent 0, flower 1, ripe 2, fallen 3, picked 4) and cycle |
| 6–9 | Three twig indices and slot, with exclusive limits 8, 6, 5 and 9 |
| 10–14 | One bit per unavailable axis in preorder. A cut sets 37, 6 or 1 bits depending on depth. |

Operations 0 through 8 are grow, sleep, wake, die, cut, flower, ripen, fall
and pick. The first four use an empty path. A cut needs one to three indices.
Fruit operations name a full twig and slot. The last three also name a cycle.

Status 0 is reserved for a trap and 1 means success. Codes 2 through 8
represent stale stamp, growth exhausted, missing site, cycles exhausted,
missing organ, invalid fruit transition and invalid change respectively.
Code 9 flags an invalid argument layout, phase or operation.

The two exhausted counters and malformed arguments are tested by injecting
boundary values in Blood alone. The comparison covers a bounded set of
histories for one topology with one active fruit. The buffer assumes trusted
state and loses the order of earlier cuts. Only the host journal retains the
full history. These checks establish neither exhaustive equivalence nor a
speed or memory advantage. They cover native calls only.
