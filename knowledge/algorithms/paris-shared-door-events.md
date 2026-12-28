---
type: Algorithm
title: Replaying shared Paris door ownership
description: Restore a door, its collision releases and ownership transfers from one ordered history shared by live regions.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/door/shared_events.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, recovery, storage, replication]
sources:
  - id: authority
    title: Live transfer and member acknowledgement
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/door/authority.rs
  - id: unit
    title: Compaction and snapshot comparisons
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/door/tests.rs
  - id: process
    title: Clocked process replacement
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/support/walker_clock_boundary.rs
generated: { by: "OpenAI/Codex", at: "2026-12-18T17:34:30Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A replacement door owner must recover the latest decision, the right
to accept the next edit and any earlier receipt a client might retry.
A transfer may happen before the next physical release.

# Idea

Record edits and completed transfers in the order established by the
[ownership lock](door-ownership.md). Bind the checkpoint to the visit,
ID ledger, door identity and coordinator clock. Keep each live
destination acknowledgement separate from the durable history.[^authority]

# Method

Use the [exclusive decision function](paris-door-events.md) with the
current owner and epoch. Store the actor's operation key and arguments,
the owner and the sampled release ceiling. Physical changes first
affect collision at its successor. A routed decision can occur while
simulation ticks are held.

Before a new transfer, verify the live destination lease and the
acknowledged entity, epoch and journal position. Record the source,
destination, previous epoch and release ceiling. Replay checks the
source and epoch and repeats the authority change without consulting
earlier processes. Both kinds of change advance journal position.
The array order distinguishes commits at the same tick.

Before decision 65, checkpoint the prior authority and door together
and start a new suffix. One atomic replacement contains the history
and a domain-separated digest over the history, reconstructed
authority and reconstructed door. Readers check it before publishing.
The transfer command recognises the shared history by its envelope.

# Invariants

Only the current owner can commit a new operation. Retrying a retained
operation or the last completed transfer adds no entry. Rejections
from revision checks do advance position. An unchanged state leaves
the collision timeline intact. Clock regression prevents new commits.
Participants must agree on storage mode and canonical clock path.

# Cost

Every refresh, including a physical pose read, decodes a checkpoint,
replays up to 64 decisions and verifies the digest under the existing
lock. Every write also serialises the next record and synchronises
storage. Receipt storage grows with writer count and the timeline
grows with distinct effective releases. The pilot measures file size
and correctness. It establishes no improvement in update time.

# Failure modes

The trusted filesystem must preserve locks and atomic replacement.
A valid older history can still be substituted when all workers are
offline. Reader contention can delay a routed reply or produce a
conservative collision check. Two independently writable copies can
diverge. There is no cross-object transaction with the resident roster.

# Alternatives

The default shared snapshot avoids replay on each read. A separate
transfer file would also need an atomic ordering with ordinary edits.

# Oracle

From the repository root run

```sh
cargo test --locked -p osage-world-paris --lib shared_events -- --nocapture
cargo test --locked -p osage-paris-server --test visit_region_ids shared_door_events -- --nocapture
```

The snapshot comparison[^unit] opens and closes 63 times, refuses
a stale destination, transfers from A to B, restarts B, closes the
door, records a stale revision and transfers back. After both peers
exit, A must reconstruct all shared snapshot bytes and reproduce the
same contact at ticks 10 through 12. The local run produced a 7,680-byte
snapshot and an 8,125-byte event file. Paths and numeric digest arrays
can change the sizes. A logical-door trial also checks mode changes,
clock regression and digest mismatch.

The two-process trial[^process] opens at tick 101, transfers to B,
stops both servers and retries the transfer offline. At tick 102 both
replacements report the original ID, B at epoch 2 and revision 1.
Retrying the opening through A leaves the durable bytes unchanged.
The walker on B crosses in 36 inputs, reaching z = −0.2996078 m in
the local run. A close routed through A records release 121 as the
third entry. This last assertion checks the stored release only.

# Reuse

Select the same event mode on every member of a new shared door.
Keep the [routed action](door-action-routing.md) and transfer protocol.
Follow the [visit procedure](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/region-ids.md).

[^authority]: Only a fresh transfer requires a prepared live destination.
[^unit]: Both variants use the same path and reservation namespace.
[^process]: The Linux test uses the independent walker service on loopback.
