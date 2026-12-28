---
type: Algorithm
title: Advancing independent regions from a shared released tick
description: A late region starts at the current world tick and executes each subsequent logical step released by a coordinator.
resource: https://github.com/smichea/osage/blob/main/crates/osage-server/src/shared_tick.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [region, simulation, time]
sources:
  - id: q16
    title: Q16 — Two regions with a single writer per object
    resource: https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md
generated: { by: "OpenAI/Codex", at: "2026-12-14T20:17:43Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Two regions with different startup times need a common simulation tick to transfer an object at an agreed boundary.[^q16] Wall time alone cannot tell a late region which step the world has released.

# Idea

A coordinator stores one inclusive unsigned tick in a file shared by the regions. Each region samples it at admission and can process every subsequent released step at its own pace.

# Method

The operator creates the file before starting any region. The coordinator publishes a complete decimal value by syncing a temporary file, renaming it over the clock on the same filesystem, and syncing the parent directory. Regions reopen the path for every sample. At admission, the region reads tick T, sets its simulation tick to T, and seeds elapsed virtual time to T times the nominal period rounded to nanoseconds. Startup and the gateway readiness announcement run at T with zero elapsed delta. An observer may connect while the clock is paused. Its world-side join takes effect on the next released update.

After startup, remember the greatest release seen. If the newly read release is ahead of the last completed tick, execute exactly one normal update with one nominal period of virtual time. Read again before the next update. A larger release therefore makes each intervening tick eligible to run.

# Invariants

Every continuously active region runs consecutive logical steps. Regions with the same configured frequency use the same nominal virtual time at a given tick. The coordinator may release a step while a slower region is still processing earlier ones. An object handoff also needs evidence that its writer and recipient reached the required boundary.

# Cost

A paused region polls every four milliseconds. Each catch-up step incurs a file sample and a complete simulation update. The gap measured in ticks determines the work. With `RUST_LOG=osage_server::shared_tick=debug`, the region emits its completed `tick`, admitted session count `members` and `update_us`. The monotonic interval covers the full Bevy update, including any wait inside a world system. File polling, time held by the coordinator between updates, and subsequent socket delivery fall outside that interval.

The optional GNU/Linux build feature `region-heap-probe` reuses the workspace libc dependency. Set OSAGE_REGION_HEAP to observe for one mallinfo2 snapshot per logical second at the midpoint. With trim and an explicit OSAGE_REGION_TRIM_TICK, one malloc_trim(0) call runs after the update at that tick. Debug output records the return value and duration. Timing includes the enabled probe and its logging inside the step. The [adaptive mode](region-heap-contraction.md) instead watches population and heap changes. The optional adaptive-empty variant lowers the thresholds for an empty worker. These are diagnostics for the [district load oracle](../oracles/paris-district-load.md#allocator-probe-d-604). The default build omits the probe.

The debug trace also records the release sampled before the update, monotonic update and gap nanoseconds, clock read count, time reading and time sleeping. The gap starts at the preceding return, or at loop entry for the first update. The [loop audit](../oracles/tag-live-age.md#regional-loop-intervals) compares complete cycles before, during and after recovery.

The [stage audit](../oracles/tag-live-age.md#inside-a-regional-update) uses the outer wall timestamps in the debug event to join the inner monotonic update to the inbox and world traces.

# Failure modes

A missing or malformed file, an I/O error, or an observed decrease after admission stops the region. A fresh process admits at the current release. Recovering an object's own state, detecting skipped work after a crash, and preventing a publisher from rolling back while all regions are offline require durable world-specific records.

# Alternatives

The default server uses its local scheduler. Worlds with an absolute-deadline configuration also support local, monotonic wall-time pacing.

# Oracle

The server integration tests log startup, tick and virtual time during pauses and jumps. Two independent server processes admit WebSocket observers at different releases, publish the same orbit at a later common tick, and exit when the release regresses. A separate gateway rejects the region-only clock option. [Shared tick tests](https://github.com/smichea/osage/blob/main/crates/osage-server/tests/shared_tick.rs)

The Paris load trial runs two regional servers with two, eight and sixteen authenticated moving players, split evenly, and an unanchored observer on each gateway. It holds each measured tick until the SDK receives its complete sporting display or explicit incomplete marker. The JSON records timings by region, protobuf bytes by socket, and the number of complete displays. The SDK supplies the length of each received protobuf payload before decoding. The report checks the decoded outer envelope against that length and independently adds the reported fields back to each channel and socket total. `wire_breakdown` indexes entity data by the replicated ID and the type announced in the Welcome. `entities` identifies players, gates and scene objects. Each player socket carries its own `controlled_actor` ID.

State datagrams use their original server tick, including late packets drained while reading the following display. Reliable messages are counted between successive display markers. In each reliable component change the enclosing message, entity ID, type and byte-string header count towards the component’s `envelope`. For a batched state message, each entry owns its repeated-field prefix and component wrapper. The packet’s tick, server time and outer envelope stay separate. Inside sporting and ordinary transform poses, vector and quaternion coordinates include their protobuf field keys. The nested message keys and length prefixes are recorded under `frame`. Walk confirmations expose their sequence and three coordinates separately. This weighs the simulation and replication of a nearby population with a moving gate. It excludes transport framing, encryption, and browser rendering. [Load trial](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/support/tag_regional_load.rs)

```sh
OSAGE_REGIONAL_LOAD_REPORT=/tmp/regional-load.json cargo test -p osage-paris-server \
  --test visit_region_ids regional_tag::load -- --ignored --nocapture --test-threads=1
```

The 11 December 2026 trial used the Grenelle bridge manifest `27dcb01df65a83672865ba3ef61cc3d04d7cef980a24ed232efe6c82453be922` and the compact sporting pose with implicit unit scale. Each cell used two live regions, 12 warm-up ticks, then 48 measured ticks. Each player issued two numbered walk substeps per tick and stayed within the other players’ neighbourhood. The gate moved throughout. Both repetitions delivered all 3,072 expected displays. The columns below give mean protobuf bytes per moving player per tick. The p95 range spans the two regions and the two repetitions; the shared host ran an unoptimized server without CPU isolation.

| Gateway visibility | Players | Reliable | State transform | State walk confirmation | Shared state prefix and clock | Total bytes/player/tick | Regional update p95, ms |
|---|---:|---:|---:|---:|---:|---:|---:|
| Public | 2 | 140.75 | 157.54 | 28.00 | 14.69 | 340.98 | 6.03–7.47 |
| Public | 8 | 390.88 | 469.54 | 112.00 | 14.69 | 987.10 | 9.02–9.94 |
| Public | 16 | 724.38 | 885.54 | 224.00 | 14.69 | 1,848.60 | 10.18–11.72 |
| Spatial | 2 | 140.75 | 157.54 | 28.00 | 14.69 | 340.98 | 7.75–8.92 |
| Spatial | 8 | 390.88 | 363.38 | 84.00 | 14.69 | 852.94 | 10.84–12.34 |
| Spatial | 16 | 724.38 | 347.12 | 93.62 | 14.69 | 1,179.81 | 14.51–17.56 |

The stable-population reliable stream consisted entirely of sporting display changes. At 16 players each socket received 41.6875 bytes per tick for its own pose, the same amount for each of 15 other players and for the gate, and 15.6875 for the world marker. The resulting 724.375 bytes split into 289 for translation, 119 for rotation, 34 for the pose field prefixes, 48.375 for ticks, 36 for completeness flags and 198 for outer messages and component wrappers. An unanchored spatial observer received 57.375 reliable and 67.23 state bytes per tick at each density.

At 16 players on a public socket, each region published walk confirmations for its eight locally simulated bodies. Each confirmation used 28 bytes including its wrapper. The player’s own transform and confirmation together used 80 state bytes per tick. On a spatial socket, the Paris budget of 14,400 volatile bytes per simulation second paced batches by recipient, while each nearby body still published the reliable sporting pose. The timing ranges and byte counts describe this moving cluster and its two observers. [Spatial bandwidth policy](https://github.com/smichea/osage/blob/main/worlds/paris/world/src/spatial.rs)

The orientation experiment used the same receivers and frozen server executables. It replaced an unchanged quaternion with an explicit instruction to reuse that entity’s immediately preceding rotation. Below, slash-separated values give the reference followed by this candidate. State measurements count the full volatile protobuf payload. The range in each p95 column covers both regions and both runs on the shared host.

| Fixed heading | Players | Reliable B/player/tick | State B/player/tick | Regional p95 reference, ms | Regional p95 candidate, ms |
|---|---:|---:|---:|---:|---:|
| Public | 2 | 140.75 / 125.75 | 200.23 / 200.23 | 9.24–14.94 | 12.27–15.60 |
| Public | 8 | 390.88 / 345.88 | 596.23 / 596.23 | 9.79–24.53 | 10.28–18.38 |
| Public | 16 | 724.38 / 639.38 | 1,124.23 / 1,124.23 | 10.66–22.56 | 10.30–21.75 |
| Spatial | 2 | 140.75 / 125.75 | 200.23 / 200.23 | 8.32–16.43 | 10.02–14.48 |
| Spatial | 8 | 390.88 / 345.88 | 462.06 / 462.06 | 11.61–29.12 | 11.58–21.18 |
| Spatial | 16 | 724.38 / 639.38 | 454.06–455.44 / 454.06 | 24.52–43.45 | 15.15–34.85 |

The second schedule changed heading every eight ticks while maintaining the same path. The SDK verified the three full float32 quaternions on each moving player’s state stream. The four runs, in reference–candidate–candidate–reference order, delivered all 12,288 expected complete displays. The four fixed-heading runs also delivered all 12,288. At 16 players with turns, the reliable orientation fields averaged 172.33 B/player/tick for the reference and 49.00 for the candidate, including 30.67 for reuse markers and 18.33 for explicit quaternions. The state channel continued to send the full movement samples.

| Alternating headings | Players | Reliable B/player/tick | State B/player/tick | Regional p95 reference, ms | Regional p95 candidate, ms |
|---|---:|---:|---:|---:|---:|
| Public | 2 | 147.42 / 127.63 | 206.90 / 206.90 | 9.07–10.15 | 7.34–9.17 |
| Public | 8 | 417.54 / 353.38 | 622.90 / 622.90 | 14.15–28.56 | 10.48–11.57 |
| Public | 16 | 777.71 / 654.38 | 1,177.56 / 1,177.56 | 11.00–11.91 | 11.80–12.84 |
| Spatial | 2 | 147.42 / 127.63 | 206.90 / 206.90 | 6.50–11.21 | 9.14–11.98 |
| Spatial | 8 | 417.54 / 353.38 | 452.73 / 452.73 | 10.27–16.99 | 11.91–14.99 |
| Spatial | 16 | 777.71 / 654.38 | 457.91 / 457.91 | 15.27–17.56 | 19.12–19.88 |

The complete marker alone did not establish that a legacy client had the referenced rotation. The real SDK lost nonidentity rotations on admission before and after the walker changed owner and on spatial re-entry. A skipped draw produced an 80.214° mesh error on the archived page. The candidate was rejected. The reference publishes a self-contained sporting pose for late and returning readers. [Detailed result and compatibility requirements](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#reusing-an-unchanged-orientation-across-sporting-ticks)

The local comparison receipt is `bench/out/agent-roadmap/regional-score-stages/pose-reuse/comparison.json`, SHA-256 `b92e4ab41ead508799bc8b9af994b2e276e789c0d01061f4e9ed7283c8f0108e`. It includes hashes of both server executables, the frozen SDK harnesses, all eight raw density reports and the compatibility controls.

Reproduce with `worlds/paris/server/tests/experiments/compare-rotation-reuse.sh NEW_DIRECTORY GRENELLE_MANIFEST`. The script extracts the recorded server revision, builds one v1 SDK harness, records hashes and checks the failures against the same harness. Its `traffic.tsv` gives per-player channel averages, per-region p95 and complete view counts for each run. It uses a dedicated Cargo target beneath the new directory. It needs cached Cargo dependencies and a built web SDK in the checkout’s `node_modules`; set `OSAGE_NODE_MODULES` to use another built checkout’s module directory. [Isolated comparison](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/compare-rotation-reuse.sh)

Set `OSAGE_REGIONAL_LOAD_TURNS=1` to change every walker's heading every eight ticks. The input batches cycle through 0, +0.93 and −0.47 radians. They project the same bridge walk onto the current heading so the experiment continues to exercise a nearby moving group. The trial checks each final acknowledged step and its resulting quaternion. The ordinary setting keeps the heading at zero.

For same-socket, same-tick comparison of sporting geometry against motion datagrams, set `OSAGE_CODEC_CORPUS` and `OSAGE_POSE_STATE_CORPUS` to separate output directories with the absolute encoding. The SDK recorder preserves the datagram’s own tick independently of the reliable frame. The offline replay joins by entity on each connection, counts missing transforms and compares a wrong-tick control. [Pose duplication and reproduction](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#where-the-sporting-and-motion-channels-carry-the-same-geometry)

A reader can explicitly negotiate the projection of remote sporting mirrors at the original State tick. The 48-tick comparison keeps the actual selection for each recipient before filtering, including spatial budget decisions. Its independent replay compares the union of projected and delivered ordinary components to that same connection, validates identities and preserves all controlled input acknowledgements. [Protocol, real-socket byte accounting and limitations](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#negotiated-projection-of-sporting-mirrors)

The live S5 comparison lets the shared clock advance continuously while simultaneous absolute and projected readers consume each remote body. In two impaired WebTransport runs the projected lane filled missing ticks and used fewer bytes, while its p95 generic pose was older after writer dequeue. [Per-socket observations and scope](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#mirror-freshness-under-s5-impairment)

Set `OSAGE_ID_TEST_MANIFEST` to a cooked visit manifest to run the same trial on its bridge. By default the trial generates its own walkable test grid.

# Reuse

Pass `--region-tick-file PATH` to each region, with the same `--tick HZ`. A separate `--region-only ADDR` region samples admission time after its gateway connects. Programmatic hosts set `Config::region_tick_file`. The clock accepts one to twenty ASCII decimal digits within the unsigned 64-bit range, optionally followed by LF or CRLF.

[^q16]: [Q16 — Two regions with a single writer per object](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#q16--two-regions-with-a-single-writer-per-object)

A WebTransport-only bench variant retains a generic mirror Transform on alternating ticks alongside ordinary projected readers. The four-cell S5 comparison records the continuous age of the latest actual SDK pose, increased bytes, skipped intermediate ticks and equal-tick duplicate callbacks. Both groups retain the complete reliable offer on every tick. [Live half-rate comparison and reproduction](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#half-rate-mirror-state-on-live-webtransport)

The Rust and TypeScript SDKs offer local, opt-in coalescing of a byte-identical generic Transform repeated across the two lanes at one tick. The sporting marker and original change remain observable. The ordinary SDK constructor retains every accepted change. [Callback contract, consumer replay and counters](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#opt-in-coalescing-of-generic-mirror-callbacks)
