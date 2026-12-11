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
generated: { by: "OpenAI/Codex", at: "2026-12-11T07:55:31Z" }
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

A paused region polls every four milliseconds. Each catch-up step incurs a file sample and a complete simulation update. The gap measured in ticks determines the work. With `RUST_LOG=osage_server::shared_tick=debug`, the region emits its completed `tick` and `update_us`. The monotonic interval covers the full Bevy update, including any wait inside a world system. File polling, time held by the coordinator between updates, and subsequent socket delivery fall outside that interval.

# Failure modes

A missing or malformed file, an I/O error, or an observed decrease after admission stops the region. A fresh process admits at the current release. Recovering an object's own state, detecting skipped work after a crash, and preventing a publisher from rolling back while all regions are offline require durable world-specific records.

# Alternatives

The default server uses its local scheduler. Worlds with an absolute-deadline configuration also support local, monotonic wall-time pacing.

# Oracle

The server integration tests log startup, tick and virtual time during pauses and jumps. Two independent server processes admit WebSocket observers at different releases, publish the same orbit at a later common tick, and exit when the release regresses. A separate gateway rejects the region-only clock option. [Shared tick tests](https://github.com/smichea/osage/blob/main/crates/osage-server/tests/shared_tick.rs)

The Paris load trial runs two regional servers with two and eight authenticated moving players, split evenly, and an unanchored observer on each gateway. It holds each measured tick until the SDK receives its complete sporting display or explicit incomplete marker. The JSON records timings by region, protobuf bytes by socket, and the number of complete displays. State datagrams are counted separately from reliable messages even on WebSocket. This weighs the simulation and replication of a nearby population with a moving gate. It excludes transport framing, encryption, and browser rendering. [Load trial](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/support/tag_regional_load.rs)

```sh
OSAGE_REGIONAL_LOAD_REPORT=/tmp/regional-load.json cargo test -p osage-paris-server \
  --test visit_region_ids regional_tag::load -- --ignored --nocapture --test-threads=1
```

Set `OSAGE_ID_TEST_MANIFEST` to a cooked visit manifest to run the same trial on its bridge. By default the trial generates its own walkable test grid.

# Reuse

Pass `--region-tick-file PATH` to each region, with the same `--tick HZ`. A separate `--region-only ADDR` region samples admission time after its gateway connects. Programmatic hosts set `Config::region_tick_file`. The clock accepts one to twenty ASCII decimal digits within the unsigned 64-bit range, optionally followed by LF or CRLF.

[^q16]: [Q16 — Two regions with a single writer per object](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#q16--two-regions-with-a-single-writer-per-object)
