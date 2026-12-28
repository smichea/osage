---
type: Algorithm
title: Fencing a shared door by ownership epoch
description: Two live regions publish the same door and serialize its mutations and ownership transfers on one durable journal.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/door/authority.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, region, replication, persistence]
sources:
  - id: q16
    title: Q16 — Two regions with a single writer per object
    resource: https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md
generated: { by: "OpenAI/Codex", at: "2026-12-21T00:25:01Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A player can click a door while its authority moves between regions.[^q16] The same region can regain authority before the request arrives, with the door still at the revision the player saw.

# Idea

Give the door a permanent entity ID, a visible revision for its state and an epoch that increases on every transfer. Bind each intent to the epoch the client saw. Serialize validation, recording its outcome and transferring ownership on the same object.

# Method

Regions load the current record under a transaction lock. A destination with a live process lease acknowledges the object's identity, manifest, epoch and journal position. The coordinator checks that acknowledgement and the expected current owner and epoch under the transaction lock. It writes the next owner, epoch and position with the existing door and operation history in one atomic replacement and synchronizes the directory. A repeat of the last transfer can retrieve its committed result.

For a new edit, take the same lock, reload the record and check the handling region, requested epoch and content revision. Persist the operation outcome together with any state change before acknowledging the client. A recorded outcome can be retrieved with its original operation key and parameters on the current owner. Shadows publish the durable door state on their own reliable component streams. In the optional Linux relay mode, a shadow also forwards the authenticated operation to the current owner over a private same-host connection. [Door action routing](/algorithms/door-action-routing.md)

# Invariants

Ownership changes preserve the entity ID and application revision. Each accepted state change advances the application revision once. Replaying a recorded result preserves the current state. The destination must acknowledge even a new recorded outcome that left the visible state unchanged.

# Cost

A region on this pilot reads the journal on its simulation updates. A committed edit or transfer writes a complete replacement record and synchronizes it. Cost grows with the retained client outcome history. Runtime measurements on the static door do not establish the cost of moving a physics island.

# Failure modes

A missing or behind destination cannot be selected. [Explicit retirement or the last application clone](../modules/paris-journal-locks.md) releases the lease. After a crash the operating system can defer release until the last duplicate closes. By default a restart retains the recorded destination. With [local failover](door-failover.md), a surviving member can take over after lease loss. A suspended process can retain a lease after acknowledging a snapshot. An independently writable copy of the ledger or journal invalidates the single-storage assumption.

# Alternatives

A store providing transactional compare-and-swap could hold the owner, state and outcome atomically. Moving live actors additionally requires a shared tick boundary, ordered neighbouring inputs and contact history.

# Oracle

Two SDK sessions stay connected across a transfer and observe the same ID and revision. The local Linux trial queues an old request on its TCP connection while the source is suspended. The two-region runner also compares edits with a live one-region control. [SDK tests](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/support/door_transfer.rs)

# Reuse

For a fresh clocked visit, [shared event replay](paris-shared-door-events.md)
persists each transfer together with the edits on either side. The same
live acknowledgement rules apply. Retrying a completed transfer needs
only the durable record.

The current component is the Paris door. The operator supplies a common authoritative filesystem, manifest and ID ledger, with a distinct name per region. [Procedure](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/region-ids.md) · [Entity ID allocation](/algorithms/entity-id-reservations.md)

[^q16]: [Two regions with a single writer per object](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#q16--two-regions-with-a-single-writer-per-object).
