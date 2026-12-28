---
type: Module
title: Paris resident identities
description: Restore each authored patrol's public entity and appearance across local region restarts.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/passers/roster.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, persistence, pedestrians]
sources:
  - id: ids
    title: World entity reservations and recovery namespace
    resource: https://github.com/smichea/osage/blob/main/crates/osage-world-module-api/src/lib.rs
  - id: restart
    title: Public SDK restart tests
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/visit_region_ids.rs
generated: { by: "OpenAI/Codex", at: "2026-12-18T12:51:34Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Keep the same public entity and look for each authored street walker
when a local visit restarts at a different [timetable phase](../algorithms/cold-patrol.md).

# Concepts

The manifest digest and the original index in its patrol list identify
a slot. A blocked or overlapping route retains its slot while absent.

# Architecture

The visit holds an exclusive journal lock through the walk grid.
Startup allocates all slots from the durable allocator [^ids] and saves
one ordered record before publishing any resident. Recovery reads the
record under the same lock and checks it against the first reservation.
The ordinary placement pass selects each ID by its original slot.
The manifest binds optional endpoint waits. The timetable recovers
the remaining wait from elapsed ticks. When a completed leg shifts
the schedule, keep its latest arrival under that resident's ID. The
automatic clock and all changes in one release share an atomic save
after the last substep and before pose publication.

# Interfaces

Use `--create-visit-residents FILE` once and `--visit-residents FILE`
on recovery. Both require a mapped visit with authored patrols and
a ledger or source descriptor. By default the operator supplies the
elapsed tick. With `--visit-resident-clock` on both launches, the
roster also stores the original sample and latest committed clock reading.

For a [coordinated visit](../algorithms/shared-region-tick.md) subtract
the original release from the startup Tick resource. Otherwise subtract
Unix nanoseconds first and round down to whole 30 Hz ticks once. Both
cases include time spent offline. Only the regional clock respects a
coordinator pause. The optional [group checkpoint](resident-checkpoints.md)
also stores movement during a detour and replays short interruptions.

# Invariants

Check canonical deployment paths, exact manifest, slot count, positive
strictly increasing IDs, record digest, ledger namespace and previous
reservation ceiling. Timed rosters require the same clock kind and
canonical coordinator path. Check that each arrival belongs to an ID
with authored waits and fits between the origin and committed reading. Never allocate a replacement for a missing record.

# Knowledge

Run `cargo test -p osage-world-paris --lib passers::roster` to exercise
a failed refill, a second writer, changed or copied stores, duplicate
IDs, wrong namespace, rollback and recovery without consuming a fresh ID.
Run `cargo test -p osage-paris-server --test visit_region_ids resident_roster`
for the public restart test [^restart] with a two-ID reservation size.
The `resident_clock` test starts at releases 100, 1000 and 1300. At
six and twelve ticks after each startup the SDK checks identity and
horizontal position within 1 mm on a straight 28 m walk. The
`resident_detour` test compares an interrupted and a continuous
departure after walking around a stopped neighbour.

# Reuse

Keep the lock and record under one regional owner. A single record costs
linear space and one atomic replacement at creation. Recovery validates
the ID list in linear time and checks each stored arrival with a binary
search. Automatic timing spends one additional
atomic replacement when the clock advanced. Manual recovery and repeated
releases leave the record untouched. Each arrival scans the route
once and checks the previous correction in an ordered map. On-time
arrivals skip the write unless a group checkpoint is due. A change rewrites and syncs the whole roster
once per affected tick, which can delay a busy region. The optional
[background writer](resident-writer.md) queues whole copies and waits
when storage falls behind. Published arrivals can then precede the save.

# Limits

The rollback check covers startup samples and committed corrections. A crash can lose later
live progress if the coordinator itself regresses. Host time corrections
can advance the schedule. The digest detects damage inside trusted storage. An operator able to
rewrite both data and digest can forge a record. Restoring a lost file,
migrating a manifest, transferring live residents and reconstructing player
interactions require separate mechanisms.

[^ids]: [Entity allocator](https://github.com/smichea/osage/blob/main/crates/osage-world-module-api/src/lib.rs).
[^restart]: [Visit tests](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/visit_region_ids.rs).
