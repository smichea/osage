---
type: Module
title: Paris shared door outbox
description: Recover a compact logical door state at independent recipients across transfers and delayed deliveries.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/door/outbox.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, persistence, replication]
sources:
  - id: tests
    title: Compaction and delayed deliveries
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/door/tests.rs
  - id: recipients
    title: Two recipient files and real server exits
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/support/door_transfer.rs
generated: { by: "OpenAI/Codex", at: "2026-12-18T17:53:09Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Recover the latest replicated DoorState after missing an arbitrary
number of edits or [ownership transfers](../algorithms/door-ownership.md).
A publisher can restart after the private commit and before delivery.

# Concepts

The private journal serves as a compacted outbox. Each transaction
already commits every input needed to reconstruct the public state.
The stream is the ledger namespace, manifest digest and permanent
entity ID. Each recipient has one file containing its latest state
and enough information to reject stale deliveries after restart.

# Architecture

The publisher holds a shared read transaction while opening the
snapshot or validating and [replaying the event record](../algorithms/paris-shared-door-events.md).
It verifies the stored path and stream, then syncs the directory in
case the writer died after rename. The public projection contains the
stream, owner, epoch, revision, open bit and domain-separated checksum.
Only the publisher needs the private journal. Recipient installation
uses an independent exclusive writer lock and atomic replacement.

# Interfaces

Supply the trusted Stream separately to Projection::read on the owner,
Projection::apply on the recipient and Projection::state when reading
a deserialised projection. Apply returns true for an installation and
false for a matching or superseded delivery. Retry transient lock or
storage failures. Inspect invalid records before retrying them.

# Invariants

Epoch and revision never decrease together or separately during
installation. An epoch has one owner. Adjacent epochs must change
owner, while a later return is valid. The closed initial state and
toggle-only revision changes make odd revisions open. Two records
ordered in opposite directions by epoch and revision conflict. A
failed validation leaves the previous recipient file intact.

# Knowledge

D-568 extends the [one-way bollard projection](paris-bollard-outbox.md)
to successive changes. Recipients can skip intermediate states.
A private rejection adds no public version. No extra owner write is
needed. The local 70-operation test[^tests] recorded 7,519 private
snapshot bytes or 8,632 private event bytes and 355 public bytes in
either case. Paths and numeric checksum arrays vary between fixtures.

# Reuse

Run the compaction and recipient crash tests[^recipients] from the root.

```sh
cargo test --locked --offline -p osage-world-paris --lib door_outbox -- --nocapture
cargo test --locked --offline -p osage-paris-server --test visit_region_ids door_outbox
```

See the [populated trial](../oracles/paris-district-restart.md#owner-exit)
for comparison with SDK readers.

# Limits

This provides the current logical state. Collision timelines, private
receipts and individual intermediate transitions remain on the owner.
The checksum detects corruption. A [local publisher](paris-door-delivery.md) schedules delivery.
Authentication and recovery from a rolled-back recipient file are separate concerns.
The one-shot command operates on local files.

[^tests]: The event writer rotates its checkpoint after 64 entries.
[^recipients]: The CLI test interrupts one recipient before replacement and retries after both regions exit.
