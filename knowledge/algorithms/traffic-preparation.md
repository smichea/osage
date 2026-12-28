---
type: Algorithm
title: Preparing traffic for selected missions
description: Validate individual journeys during inspection and share the prepared conflict tables of identical live plans.
resource: https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/library.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [missions, navigation, scheduling, authoring]
sources:
  - id: once
    title: Rust OnceLock initialization
    resource: https://doc.rust-lang.org/std/sync/struct.OnceLock.html#method.get_or_init
  - id: weak
    title: Rust weak references
    resource: https://doc.rust-lang.org/std/sync/struct.Weak.html
  - id: singleflight
    title: Suppressing duplicate calls in Go
    resource: https://pkg.go.dev/golang.org/x/sync/singleflight
  - id: moka
    title: Moka concurrent cache initialization
    resource: https://docs.rs/moka/latest/moka/sync/struct.Cache.html#method.get_with
generated: { by: "OpenAI/Codex", at: "2026-12-20T22:49:51Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Authors [review dates](dated-proposals.md) and change missions
before anyone travels. Building every pair of conflicting starts
can take several seconds each time. Keeping a table for every
candidate multiplies the cost in memory. Deferring it to the
first movement order would stall an active world.

# Idea

Validate the geometry while reviewing a candidate. Prepare the
[departure index](departure-windows.md) when a selected program
is ready to run. Use the complete reserved geometry to recognize
identical plans. A second owner can use the same immutable data
even if its objectives and opening hours differ.

# Method

1. Build places and directed [courses](standing-places.md) for
   this reading's actual people. With simultaneous clearance
   enabled, validate and record every swept trajectory. Preserve
   all errors. Preview, review and planning stop short of building
   pair tables.
2. On selection resolve the choice, verify the input bindings,
   reconstruct the world and check the producers and objectives.
   For a reference package also check the cast, observations and
   agreements and bind the archive. Keep the newly built space
   and rules.
3. For a selected plan with simultaneous clearance, the
   [library](experience-library.md) and its clones share one
   protected weak reference[^weak]. Upgrade it under the lock.
   Compare all grids, places, courses and motion data, including
   the actor and link keys, widths, timed spans and coordinates.
   If equal, adopt that standing plan. Otherwise install a weak
   reference to this one. Release the lock.
4. Initialize the [motion plan](https://github.com/smichea/osage/blob/main/crates/osage-world-build/src/traffic/aisle.rs)
   once[^once]. Try the short masks, then the longer windows.
   Store an empty index if direct sweeps are necessary. Finish
   before returning a compiled package or linked program.
   An independent flat draft skips step 3.
5. Opening a [traffic calendar](https://github.com/smichea/osage/blob/main/crates/osage-world-build/src/traffic.rs)
   also ensures preparation for direct callers of the spatial
   module. Keep holds and reservations private to that calendar.

# Invariants

* The initialization state contributes nothing to plan equality,
  reports or decisions. Direct and indexed admissions must agree
  down to the last [geometric witness](concurrent-crossings.md).
* Sharing depends on the compiled data. No name, revision number
  or hash alone authorizes it. New hours, capacities and required
  journeys still apply. The selected package retains its own
  sources, memories, obligations and archive identity.
* Inspection and failed validation leave the last selected plan
  alone. The library cannot keep the selected geometry alive
  through its weak reference.

# Cost

Comparing two standing plans takes linear time in the size of the
reserved geometry and traces in the worst case. The lock covers
that comparison. Preparing the pair tables takes place outside it.
A match saves the pair work and its retained index. Both sets
of standing geometry can briefly coexist. Each candidate still
pays for reconstruction, validation and its individual routes.

# Failure modes

One changed trace can require a full preparation. Interleaving
different plans can displace an equivalent live plan. Dropping
the last owner or opening an independent library loses reuse.
Any of these cases can increase work without changing a route.
Programs for custom authorities also pay for preparation if they
never open a calendar. No incremental repair of changed pairs
is attempted.

# Alternatives

Duplicate suppression in Go[^singleflight] covers concurrent
requests. A keyed cache such as Moka[^moka] can retain several
previous results and coordinate their creation. Here the identity
is the actual standing plan and its lifetime follows its owners.
The [design review](https://github.com/smichea/osage/blob/main/design/decisions.md#d-1003--prepare-door-conflicts-once-for-selected-builds-with-the-same-geometry)
uses eager preparation in Osage as the measured baseline.

# Oracle

```sh
cargo test --locked -p osage-world-build --lib rooms::tests::paths::concurrent
cargo test --locked -p osage-scenario --lib library::tests
cargo test --locked -p osage-scenario --test library preparation
cargo test --release --locked -p osage-scenario --test library compare_mission_preparation -- --ignored --nocapture
```

[Inspect and select](https://github.com/smichea/osage/blob/main/crates/osage-scenario/tests/library/passages/preparation.rs)
two missions for 512 people at four walking speeds. The second
requires an additional trip for actor 100. Keep both inspections
and both packages alive. Open the two runs and submit 512
opposing orders to each. Compare the complete attempts including
their explanations. The repeatable control explicitly prepares
both inspected maps and compiles the variant in another library.

On 20 December 2026 three pairs of release processes ran on an
i5-1335U with Rust 1.99.0. Alternate which version goes first.
The measurements compare the original eager binary with the
selected-build version, one policy per process. Measure the whole
test with a monotonic clock and peak resident memory with Linux
`wait4`. Ranges include all three pairs.

| Operation | Eager | Selected |
| --- | ---: | ---: |
| Preview | 3.73–3.88 s | 26.31–28.42 ms |
| Review | 3.81–4.00 s | 26.55–28.56 ms |
| First approved build | 3.76–3.94 s | 3.80–4.06 s |
| Second mission | 3.80–3.92 s | 25.54–40.04 ms |
| Open either run | 4.07–17.69 µs | 5.15–13.46 µs |
| First 512 attempts | 7.91–10.79 ms | 8.05–8.77 ms |
| Whole test | 15.14–15.79 s | 3.92–4.16 s |
| Peak process memory | 205.7–208.0 MiB | 103.2–103.5 MiB |

The new path retained one 29,114,407-byte index for these four
products. The first compilation still takes seconds. This test
does not establish a speedup for the first build, a rendering
budget or a comparison with an external cache implementation.

During a concurrent workspace build the repeatable four-table
control and the single-table variant produced identical attempts.
Under that load the variant took 43.47 ms for preview, 48.15 ms for
review, 8.06 s for its first compilation and 51.04 ms for its second.
The two bursts took 18.92 and 21.59 ms. These exceed the earlier
16 ms target under contention.

# Reuse

Keep a selected package alive while compiling a mission variant
in the same library. If building a space directly, call
`Standing::prepare_traffic` before opening the first calendar.
See the [authoring example](https://github.com/smichea/osage/blob/main/design/16-experience-library.md#compare-two-missions-in-the-same-rooms).

[^once]: [Rust initialization semantics](https://doc.rust-lang.org/std/sync/struct.OnceLock.html#method.get_or_init).
[^weak]: [Ownership and lifetime of Weak](https://doc.rust-lang.org/std/sync/struct.Weak.html).
[^singleflight]: [Go duplicate call suppression](https://pkg.go.dev/golang.org/x/sync/singleflight).
[^moka]: [Moka synchronous get_with](https://docs.rs/moka/latest/moka/sync/struct.Cache.html#method.get_with).
