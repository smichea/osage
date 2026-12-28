---
type: Module
title: Paris read-only door replica
description: Publish local projected door changes to SDK readers with a stable entity ID and no interaction authority.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/door/replica.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, region, replication]
sources:
  - id: stream
    title: Door stream validation and ordering
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/door/outbox.rs
  - id: sdk
    title: Read-only visit with two original regions
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/support/door_transfer.rs
generated: { by: "OpenAI/Codex", at: "2026-12-18T18:03:01Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Expose the [public projection](paris-door-outbox.md) to SDK readers
in a separate Paris visit. The visit holds no door membership lease.

# Concepts

The local copy is the initial durable state. An independently supplied
stream binds the door to a ledger namespace, manifest and permanent ID.
The [publisher](paris-door-delivery.md) can be offline at startup.

# Architecture

Replica::open validates the initial projection and manifest. At startup
the region validates the ID against its shared allocator. Spawn one
entity at the same hinge as the original. A background thread polls
the projection every 100 ms and replaces a shared pointer only for
a newer version. The region tries the lock once per update and
sets the reliable DoorState component when the pointer changes.

# Interfaces

Use `--visit-door-follow RECIPIENT STREAM` on a local logical visit.
ReplicaVisit wraps the active world, forwarding its original actions,
descriptors and spatial interest. It adds one component type when
configured. Combining a replica with a door writer is invalid.

# Invariants

The replica registers no door action. Missing or corrupt files preserve
the live state. Greater owner epoch alone can change the state. Apply
the same two-counter ordering as the publisher.[^stream]

# Knowledge

D-570 reuses the remote reservation check from the [bollard follower](paris-bollard-relay.md).
One reader thread repeatedly decodes a small file. Only startup needs
the shared allocator. Both region and delivery polling intervals
contribute to end-to-end delay.

# Reuse

Run the SDK trial[^sdk] from the repository root.

```sh
cargo test --locked --offline -p osage-paris-server --test visit_region_ids door_delivery -- --nocapture
```

In the [three local runs](paris-door-delivery.md#reuse), the third
region's SDK reader observed the opening within 190 ms of the writer
receipt. It saw the transfer without a revision change and rejected
an edit. A new observer saw the retained state during file rollback.
The final restart used only the local copy, stream, ledger and visit
after the publisher and both original servers had stopped.

# Limits

Use a logical door. A physical panel needs the original release
timeline. A stale copy that replaces the receipt while the reader is
offline can be detected only with an independent freshness reference.
Restart requires a readable, valid projection.

[^stream]: A delivery with opposite changes to epoch and revision conflicts.
[^sdk]: The third region receives a copy and the stream binding only.
