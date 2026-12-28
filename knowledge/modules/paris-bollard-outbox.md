---
type: Module
title: Paris bollard outbox
description: Recover a committed detachment and apply its public projection once per local recipient.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/bollard/outbox.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, persistence, replication]
sources:
  - id: journal
    title: Region journal
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/journal.rs
  - id: restart
    title: SDK restart test
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/support/bollard.rs
generated: { by: "OpenAI/Codex", at: "2026-12-18T10:44:04Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Recover the [Grenelle detachment](../algorithms/mutable-bollard.md) for a late recipient even if the owner crashed before delivery.

# Concepts

The owner retains one private operation receipt and one exportable event together. A recipient retains the event itself as its snapshot and receipt. The simulation tick describes the action within its original process.

# Architecture

The owner writes one version-two journal image with the existing atomic save[^journal]. Export opens the image and syncs its directory before returning the event. An overlapping reader can see the previous anchored image and retry. Each recipient locks a dedicated local file for the duration of a read and possible save.

# Interfaces

Supply a trusted Stream from the ledger namespace, manifest hash, entity ID and model hash. Detachment::read runs on the owner. Detachment::apply returns true on first installation and false on a matching retry. After validation, state() reconstructs the replicated component.

# Invariants

Only revision one is valid. Conflicts preserve the existing recipient file. The event excludes the operation key and owner paths. Only the separate [private recovery change](paris-bollard-recovery.md) retains the retry key. An old detached journal still restores the prop. Export returns Unsupported because the original action tick is unknown.

# Knowledge

D-509 compares retention with the transient peer queue and bounded walking journal. This one-way operation requires no eviction, recipient list or additional owner save.

In two fixture runs the anchored owner record occupied 313 and 317 bytes. The detached record occupied 876 and 885 bytes respectively, including both the winner and event. Each local projection occupied 491 and 496 bytes respectively. JSON integer lengths vary with the ledger namespace, tick and digest. Both recipients matched byte for byte within each run after a failed recipient save, owner restart and repeated delivery.

# Reuse

Run the restart fixture[^restart] with the following command.

```sh
cargo test --offline -p osage-paris-server --test visit_region_ids durable_bollard_detaches_once -- --nocapture
```

# Limits

The checksum detects corruption. The [local relay](paris-bollard-relay.md) schedules delivery retries on a shared filesystem. The [TCP link](paris-bollard-link.md) supports loopback transport. Cross-host authentication remains open. The region tick cannot order changes across process restarts. Multiple revisions would require a new retention and ordering contract.

[^journal]: The owner syncs the data before renaming the temporary file.
[^restart]: The test uses two independent files and interrupts the owner between deliveries.
