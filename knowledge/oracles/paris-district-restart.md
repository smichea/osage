---
type: Attested Computation
title: Paris four-worker restart
description: Verify resident checkpoints, player input and a durable door while one of four populated districts restarts.
status: draft
tags: [oracle, paris, recovery, replication]
runtime: shell
parameters:
  - { name: OSAGE_Q20_DOOR_EVENTS, type: string, required: false }
  - { name: OSAGE_Q20_SHARED_DOOR, type: string, required: false }
  - { name: OSAGE_Q20_DOOR_FAILOVER, type: string, required: false }
executor:
  resource: https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/support/district_load.rs
  receipt: [exit_status, manifest_sha256, workers, players, residents, replaced_worker, kill_tick, restart_tick, ack_tick, shared_door, door_failover, takeover_us, door_events, door_bytes, projection_bytes, replacement_us, group_sha256, door_outcomes_sha256]
attester:
  resource: https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/support/district_restart.rs
generated: { by: "OpenAI/Codex", at: "2026-12-18T17:54:44Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Computation

Run D-562 from the workspace root with the default test profile. The
explicit ignored selection launches four loopback Paris servers, one
[ID service](../modules/entity-id-service.md) and 128 SDK players.

```sh
cargo test --locked --offline -p osage-paris-server --test visit_region_ids four_worker_restart -- --ignored --test-threads=1 --nocapture
```

Require one passing test and the JSON record after `Q20 restart`.
Use the [convergence fixture](paris-district-load.md) with 64 pairs of
interacting residents per district and 32 players at each entrance.
By default each process owns its own door and roster, with the same manifest and
[release clock](../algorithms/shared-region-tick.md). The reader waits
for the target state tick on every connection before proceeding.

1. Record the 512 authored IDs, all 128 identities and their controlled
   avatars. Require disjoint entity IDs including the four doors.
   Send eight lateral steps per player and require acknowledgement
   of the entire sequence and more than a centimetre of displacement.
2. Compare the four [group checkpoints](../modules/resident-checkpoints.md)
   at tick 60. Open the last district's door after that snapshot.
   Confirm revision one on all 32 local clients and kill worker three
   at tick 67. Keep the other 96 sessions moving through tick 90.
3. Start the replacement at tick 90 with the same stores. This requires
   the full 30-tick resident replay. Reconnect the 32 players with their
   original identities and fresh avatar IDs. Check the original open
   door at tick 96. Close it and send movement on all four districts.
   Stop the timer when all sessions have reached tick 108 with matching
   acknowledgements and the writer has received its action result.
4. Replay the opening request. Require the original outcome and a
   byte-identical journal with exactly two operations. At tick 120
   all local readers must see the door closed at revision two. The
   other three doors must remain closed at revision zero.

Compare every worker against the first uninterrupted district at ticks
60, 90 and 120. Verify the exact roster IDs separately. Hash the array
of saved group states in authored order, replacing any refuge peer ID
by its local slot. Hash only the ordered outcomes for the door digest.
This excludes temporary paths and per-run allocation namespaces.

# Local evidence

Three runs on 2026-12-18 produced the same receipts apart from elapsed
time. Replacement took 1,480,598, 1,217,968 and 1,195,829 microseconds.
These measurements include launch, reconnection, catch-up, client
processing and live updates through the acknowledgement barrier.

| Input or output | SHA-256 |
| --- | --- |
| Manifest | `e7f458632366e87792f9d417ab63395b3c427b442eccf581d7c4fc28973992d1` |
| Group at 60 | `6424f7402ad09445fc9cd4c9f5839540966f8d4acdb82677d7158cd549a975de` |
| Group at 90 | `78e9a297e1965d177dc251766002d379ca7049b23489a912b7add70d2f92db39` |
| Group at 120 | `c149b0f85c652eb48654f1731f4f9329eda98dc8b9eccbfe7cd9d38ae8e1293e` |
| Door outcomes | `9011efcd82091a005ff4a7d6cd41ee8daa3210b8000a7981b38a2cf28f4deb5b` |

## Decision replay

Set `OSAGE_Q20_DOOR_EVENTS=1` for [D-563](../algorithms/paris-door-events.md).
Worker three uses the exclusive event file for initial and replacement
startup. Require an unmodified closed checkpoint at revision zero and
two ordered inputs on releases 61–67 and 97–108. Combine their original
arguments with the accepted SDK replies for the outcome digest. Verify
that a repeat of the first command leaves the entire file unchanged.
The default still hashes the two retained snapshot outcomes directly.

Three additional pairs on 2026-12-18 alternated which format ran first.
All six reports matched the D-562 manifest, three resident digests and
door outcome digest above. File sizes include the two operations and
vary with the encoded identifiers and digest.

| Pair | Snapshot µs | Replay µs | Snapshot bytes | Replay bytes |
| --- | ---: | ---: | ---: | ---: |
| 1 | 1,729,103 | 1,695,770 | 348 | 726 |
| 2 | 1,829,059 | 1,603,115 | 347 | 722 |
| 3 | 1,747,413 | 1,471,029 | 348 | 722 |

The replay format more than doubles the size of this small record.
The whole-process times include 128 client barriers. Three pairs on
a shared host cannot isolate the time to replay the door.

## Transfer during recovery

Set `OSAGE_Q20_SHARED_DOOR=1` for D-566. Run with
`OSAGE_Q20_DOOR_EVENTS=0` and again with `OSAGE_Q20_DOOR_EVENTS=1`.
Workers two (A) and three (B) share one door journal and one canonical
ID source descriptor. The other doors and all rosters remain independent.
The initial door ID must match on both workers and differ from every
other entity recorded above.

* At tick 60 transfer from A to B. Both sets of 32 clients must see
  epoch 2 at tick 61 before B opens the door.
* Stop B at 67. Require all readers on A to see the opening at 90
  and transfer to A while B is offline. Start the timer and restart B.
* At 96 require both sets of readers to see A at epoch 3 and the
  open door. Transfer back to B and check epoch 4 at 97. Close on B.
* At 120 verify the same closed door on all 64 readers. The opening
  retry must return its epoch 2 receipt and leave epoch 4 intact.

The [shared event file](../algorithms/paris-shared-door-events.md)
must contain three transfers at releases 60, 90 and 96 interleaved
with the two edits. Compare against a snapshot at position five.
Check the writer and epoch before comparing the two receipt payloads
with the exclusive controls. Timing includes the last transfer.

Six runs on 2026-12-18 matched the manifest, all three resident
digests and the ordered door outcome digest above. The two shared
pairs reversed launch order. Changing IDs affect encoded file size.
These whole-process timings cannot isolate transfer or decoding cost.

| Door | Storage | Replacement µs | Bytes |
| --- | --- | ---: | ---: |
| Exclusive | Snapshot | 1,279,022 | 347 |
| Exclusive | Events | 1,208,701 | 727 |
| Shared | Snapshot | 1,250,230 | 698 |
| Shared | Events | 1,229,301 | 1,134 |
| Shared | Snapshot | 1,961,983 | 695 |
| Shared | Events | 1,488,782 | 1,133 |

After the tick 120 checks, both shared formats also export the
[logical projection](../modules/paris-door-outbox.md). Compare it
against all 64 affected SDK readers. Install it twice, require exactly
one write and check that the owner file remains byte-identical.
`projection_bytes` is null for exclusive doors.

Two automatic takeover runs on 2026-12-18 preserved all D-562 digests.
The snapshot produced a 401-byte projection from 697 private bytes.
The event record produced 397 bytes from 1,134 private bytes. Their
independent namespaces affect the encoded sizes. Both comparisons
with SDK readers run after the timing barriers.

## Owner exit

For D-567 use both `OSAGE_Q20_SHARED_DOOR=1` and
`OSAGE_Q20_DOOR_FAILOVER=1`. The two regions opt in to
[local failover](../algorithms/door-failover.md). Omit the transfer
command at tick 90. All 32 surviving door observers must already see
A at epoch 3 and the original opening at that barrier. The initial
assignment and final return to B still use explicit transfers.

The `takeover_us` clock starts just before releasing ticks 68 through
90 after B exits and stops after the 96 surviving clients have
processed tick 90 and the owner checks finish. It includes catch-up,
player steps, SDK delivery and a resident checkpoint. It excludes
time spent paused before release and cannot isolate detection latency.
It is null in the manual controls. The replacement clock starts later.

On 2026-12-18 all four trials matched the D-562 manifest, group and
operation digests. The event trial also matched the manual transfer
order and release numbers.

| Storage | Takeover | Through tick 90 µs | Replacement µs | Bytes |
| --- | --- | ---: | ---: | ---: |
| Snapshot | Manual | — | 1,466,404 | 693 |
| Snapshot | Automatic | 1,202,666 | 1,400,199 | 699 |
| Events | Manual | — | 1,442,417 | 1,130 |
| Events | Automatic | 1,056,062 | 1,588,716 | 1,127 |

# Limits

Failure detection and downtime before restart are outside the timer.
The default shared trial assigns the survivor explicitly. The populated
trial performs no player edit during the outage.
Players remain away from the detours. The door and roster commit
independently. The test exercises a persistent store on one host and
a short batched clock. It does not establish a full world rebuild,
player handoff, real-time pacing, bandwidth, the two-hour S7
circuit or performance on separate four-vCPU hosts.
