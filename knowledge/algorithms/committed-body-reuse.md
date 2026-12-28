---
type: Algorithm
title: Reuse of committed body positions
description: Reuse a host's current walking endpoint while checking access again on every read.
resource: https://github.com/smichea/osage/blob/main/crates/osage-server/src/scenario/body.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [missions, presentation, timing]
sources:
  - id: godot
    title: Godot physics interpolation
    resource: https://docs.godotengine.org/en/stable/tutorials/physics/interpolation/physics_interpolation_introduction.html
  - id: bevy
    title: Bevy component change detection
    resource: https://docs.rs/bevy_ecs/latest/bevy_ecs/change_detection/trait.DetectChanges.html
generated: { by: "OpenAI/Codex", at: "2026-12-20T20:54:03Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A region drawing at 60 Hz can read one 7 Hz decision eight or
nine times. Looking up the journey and fitting a [loaded doorway](loaded-doorways.md)
each time repeats work. Permission to show the crossing may
change between any two reads, even within a regional step.

# Idea

Keep the two committed endpoints through changes of phase[^godot].
Use the count of committed inputs as the change signal[^bevy].
The host changes its clock more often than its private run changes.

# Method

1. Bind a track to one host allocation, actor, origin and continuous
   audience grant. Take its last interval out before reading.
2. Reject a different host or missing regional time. After a new
   commit call `body_sample`. Remember the link ID if its grant
   predicate was called and the projection succeeded.
3. At an unchanged commit, ask the predicate about that link again.
   On success reuse the point and its waypoint flag. A waiting or
   stationary point requires no link check.
4. Choose the [interpolation interval](scenario-bodies.md#method)
   using the elapsed regional steps. A missed step resets the start
   to the current endpoint. Recompute the phase and local position
   on every read. Save the interval only after successful projection.

# Invariants

The run is append-only within this host. A failed read leaves
no interval. The caller must withdraw the body and discard the
track on loss of the audience grant. No cached point authorizes
contact, motion or publication.

# Cost

A successful repeat costs constant work plus the current grant
predicate. A new commit pays for the full projection. On x86-64
with Rust 1.99 the optional link ID increased a track from 120 to
136 bytes, or 60 to 68 KiB for 512 tracks, excluding the shared
host identity and allocator.

# Failure modes

A mutable history, or replacing the run while retaining its host
identity, would invalidate the key. A long gap may skip a corner.
When clocks match there is usually no work to save.

# Alternatives

Recomputing every read is a simple control. Precomputing the
course for each geometry and size can help on new commits, at
a cost proportional to the number of such combinations. D-993
keeps one interval per live track.

# Oracle

On 20 December 2026 run the [host tests](https://github.com/smichea/osage/blob/main/crates/osage-server/src/scenario/tests/body.rs)
and repeat the release comparison five times.

```sh
cargo test -p osage-server --lib scenario::tests::body::
taskset -c 4 nice -n 15 ionice -c3 cargo test --release -p osage-server --lib scenario::tests::body::compare_loaded_body_reads -- --exact --ignored --nocapture --test-threads=1
```

At 7, 8, 30 and 60 Hz the control and reuse branches returned
identical points and requested identical link IDs through denials,
re-entry and skipped reads. The timed trial sends 512 distinct
actors through the same 46-tick door at widths 40, 60, 70, 76 and
79 cm. They share the starting point. The trial measures projection
with a trivial grant predicate and excludes crowd separation,
simulation, transport and drawing.

Both branches read the same host, alternating first access. The
control recomputes every endpoint using the same interval layout.
All positions matched over 49 commits. Each method made 23,040,
98,816 and 197,632 checks at the respective rates.

Times in microseconds per batch of 512 on an i5-1335U, logical
CPU 4. Each entry gives the control followed by reuse. Report
the median of five statistics and the single largest observation.

| Region | Reads per actor | Mean | Median | p95 | Maximum |
| --- | ---: | ---: | ---: | ---: | ---: |
| 7 Hz | 49 | 158.4 / 163.1 | 166.3 / 171.1 | 179.1 / 180.7 | 195.2 / 270.8 |
| 30 Hz | 210 | 158.4 / 59.3 | 163.9 / 27.6 | 175.1 / 176.8 | 318.7 / 199.4 |
| 60 Hz | 420 | 157.1 / 43.4 | 162.8 / 26.8 | 176.6 / 173.1 | 216.3 / 221.8 |

Run means ranged from 157.7–166.5 / 161.7–169.3 at 7 Hz,
147.1–162.2 / 54.7–60.1 at 30 Hz and 145.1–165.3 / 39.5–44.8
at 60 Hz. Average batch time fell 62.6% and 72.4% on the faster
clocks and rose 3.0% at equal rates. The p95 still includes
new commits. There is no consistent tail improvement.

A separate [walking control](../oracles/walking-crowd.md#walking-decisions-20-december-2026)
used 512 decisions and straight routes over WebSocket with
headless SwiftShader. With the ranges setting and empty setup,
the p95 gaps between completed draws were 32.5 and 32.5 ms at T1
and 30.2 and 32.0 ms at T4. The maximum was 60.3 ms. The controller
drew 2,782 of 2,971 frames at 450 lines. Each order entered at
tick 41 after 132.9–134.1 ms and event 3 occurred at tick 111.
Both tiers kept the same stop and phase per reading. This check
does not measure door traffic or establish a real-device gain.

# Reuse

Keep one `BodyTrack` per actor and authorized audience in the
[scenario host](../modules/scenario-host.md). Continue sampling
each regional step even when the last decision is unchanged.

[^godot]: [Godot physics interpolation](https://docs.godotengine.org/en/stable/tutorials/physics/interpolation/physics_interpolation_introduction.html).
[^bevy]: [Bevy component change detection](https://docs.rs/bevy_ecs/latest/bevy_ecs/change_detection/trait.DetectChanges.html).
