---
type: Algorithm
title: Reclaiming a local door after owner exit
description: Promote an acknowledged shadow when the current local process releases its membership lease.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/door/authority.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, region, replication, recovery]
sources:
  - id: tests
    title: Competing candidates and returning owners
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/door/tests.rs
  - id: routed
    title: Editing from the same socket across owner loss
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/support/door_route.rs
generated: { by: "OpenAI/Codex", at: "2026-12-21T00:25:01Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A local region serving players can lose the remote writer for their
door. The [manual protocol](door-ownership.md) needs an external
command to appoint a successor. Waiting for a quiet interval cannot
distinguish process exit from suspension.

# Idea

Use the original membership lock to observe process exit. Let each
opted-in region compete under the same exclusive transaction that
serialises owner changes and edits.

# Method

Refresh the record and acknowledge its exact position. A shadow probes
the current owner's existing lease with a nonblocking exclusive lock.
If available, release both probe and journal guard. Try the exclusive
journal transaction once. Reload and acknowledge again. Require the
observed epoch and acquire the owner's lease a second time. Hold that
lease and the candidate's live membership through the durable transfer.
Use the same writer as an administrative transfer, including the
[ordered event](paris-shared-door-events.md) when configured.
Acknowledge the new position and publish the new epoch.

# Invariants

A returning process must claim its lease under the same transaction.
If it wins the gap, the second probe prevents a takeover. If another
candidate wins, the changed epoch prevents a second transfer. The
content revision and all recorded operation receipts survive. A
candidate cannot retire its own lease during the save.

# Cost

One extra file open, metadata checks and lock attempt per enabled
shadow refresh while the owner lives. A successful takeover also
reloads the journal, rewrites it and synchronises storage. The normal
world path pays this cost at refresh. The [relay](door-action-routing.md)
runs it on its journal thread.

# Failure modes

Assume one trusted local filesystem with stable lock files. A missing
or invalid lease file fails the refresh. A hung owner can keep its
lease. A graceful retirement [releases the lock](../modules/paris-journal-locks.md)
even if an inherited descriptor remains open. Contention can defer promotion to a later
refresh. A stopped simulation without a relay cannot poll. A failing
successor may require another transfer. This is a local process
mechanism with no network partition detection.

# Alternatives

Keep explicit transfers for planned moves or when the operator must
choose the destination. A timeout alone cannot fence a delayed owner.

# Oracle

From the repository root run

```sh
cargo test --locked --offline -p osage-world-paris --lib door_failover
cargo test --locked --offline -p osage-paris-server --test visit_region_ids door_failover
```

Race two candidates in both storage formats and check that one epoch
advances. Keep a lease alive through a clone, force reader contention
and rejoin the prior owner before retrying.[^tests] In the Linux SDK
test, require one session and walker to keep moving, retrieve the
original receipt and close the door before the old owner returns.[^routed]
Use the [populated restart](../oracles/paris-district-restart.md)
to compare with the manual control.

# Reuse

Select `--visit-door-failover` on each eligible shared region.
Recovery does not automatically transfer back to the old owner.

[^tests]: The retry must leave the entire durable record unchanged.
[^routed]: The returning region observes the closed door as a shadow.
