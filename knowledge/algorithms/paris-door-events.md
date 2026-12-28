---
type: Algorithm
title: Replaying Paris door decisions
description: Rebuild an exclusive visit door and its retry history from a checkpoint and ordered regional inputs.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/door/events.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, recovery, storage]
sources:
  - id: writer
    title: Door admission and publication
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/door.rs
  - id: test
    title: Snapshot and event comparison
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/door/tests.rs
generated: { by: "OpenAI/Codex", at: "2026-12-18T17:14:45Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

The snapshot writer[^writer] preserves the last 64 answers per principal
and incarnation. Looking at these answers alone cannot recover the
original interleaving or the release at which the door changed.

# Idea

Use the [resident checkpoint](../modules/resident-checkpoints.md)
principle for an exclusive visit door. Replay the decision itself
against its preceding state. Keep the saved suffix small enough to
validate before publishing the entity.

# Method

Bind the initial closed checkpoint to the visit manifest, canonical
clock path and durable entity identity. After admission and retry
handling, record each new decision's tick, principal, incarnation,
sequence, expected revision and requested state. Array order breaks
ties within a tick. A stale revision yields a retained rejection.
An accepted change increments the revision. An accepted no-op preserves
it. Both generate receipts.

For a [physical panel](hinged-door-contact.md), record the next
eligible collision tick only when an accepted operation changes the
state. It is the successor of the coordinator's current release ceiling.
An event accepted at tick 74 during catch-up through 80 takes effect at
81. Persist the sampled tick alongside the input. Both live execution
and replay insert that value into the same pose timeline. Later changes
for the same release replace just that pose. No replay step reads the
clock to compute an effective tick. Logical inputs omit this field and
retain the D-563 digest encoding.

At 64 inputs the next commit replaces the checkpoint with the current
journal and starts the next suffix with the new event. Stage the update
and use one synchronised file replacement. A domain-separated SHA-256
covers the serialised history and the journal produced by replay.
On startup replay into a private copy, check the digest and verify the
original identity against the [ID ledger](entity-id-reservations.md)
before publication.

# Invariants

Decision ticks never regress. Each new sequence must exceed the
previous one for that principal and incarnation. Original retries
return the earlier outcome without appending another decision. Expired
sequences and inconsistent retries cannot create a new outcome.
A clock earlier than the last persisted decision cannot activate the door.

# Cost

Each save rewrites the checkpoint and at most 64 commands. Both the
checkpoint and reconstructed journal retain receipts for every writer
incarnation. Total size therefore depends on writer count. Staging,
hashing and replay add work to the snapshot path. The physical checkpoint
retains the earlier pose timeline. It grows with distinct effective
releases even when the input suffix is compacted.

# Failure modes

A checksum catches accidental changes but cannot detect replacement
by a valid older file. Use trusted storage and retain the original
clock, path and ledger. A missing file starts a new door. The replay
window is bounded and does not provide permanent audit history.
[Shared histories](paris-shared-door-events.md) also record transfers and the original writer epoch.
Physical replay needs the original release clock and preserves the
two collision poses. It does not interpolate angular motion.

# Alternatives

Use the ordinary snapshot for a compact latest state. The [two-slot
study](walk-journal-slots.md) explores another durability boundary.
It does not retain cross-writer decision order.

# Oracle

Run the unit comparison[^test] and the [district restart](../oracles/paris-district-restart.md)
with both storage modes.

```sh
cargo test --locked -p osage-world-paris --lib door::tests::event_ -- --nocapture
cargo test --locked -p osage-world-paris --lib panel_events -- --nocapture
cargo test --locked -p osage-paris-server --test visit_region_ids physical_door_restart -- --nocapture
for mode in 0 1; do
  OSAGE_Q20_DOOR_EVENTS=$mode cargo test --locked -p osage-paris-server --test visit_region_ids four_worker_restart -- --ignored --nocapture --test-threads=1
done
```

The 140-input comparison uses two principals, including commands
that share a tick. After two checkpoint rotations the file contains the
tick 74 checkpoint and twelve inputs. The reconstructed JSON state
matches all 7,769 bytes of the direct snapshot. The event file used
9,028 bytes in the local trial. Sizes vary with path length and encoded
digest bytes. The fault test covers a failed temporary write, an
interrupted record, reordered times, duplicate sequences and altered
command arguments. The district test additionally checks the actual
release ranges and the outcome digest across process replacement.

## Physical release comparison

D-564 compares 69 decisions. After compaction the last five include
three changes at tick 74 for release 81, a no-op and a stale request.
The resulting snapshot matches all 7,279 reference bytes. The local
event file used 8,078 bytes. Check every historical passage from tick
10 through the next release after restart at ticks 80 and 150. A
regressed clock and a missing or inconsistent physical release fail.

The [SDK trial](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/support/walker_clock_boundary.rs)
kills the exclusive server after acknowledgement and before advancing
the clock. Open at tick 120 and close at 140. The collision changes
first apply at 121 and 141. Reconnect and walk forward for 36 inputs
per launch. The snapshot and replay paths matched at all 54 sampled
Z coordinates. Both closed approaches stopped at 0.52250004 m. The
open pass reached −0.2996078 m across the leaf at 0.2 m. The
test recreates the walker each time and checks the stable door ID.

# Reuse

Follow the [visit procedure](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/region-ids.md).
Keep the option on every replacement. The recovered entity is the
original exclusive door. For transfers, start with a fresh
[shared event journal](paris-shared-door-events.md).

[^writer]: The same revision decision is used during live execution and replay.
[^test]: Compare at the same store path and reservation namespace.
