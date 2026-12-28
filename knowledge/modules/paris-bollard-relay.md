---
type: Module
title: Paris bollard relay
description: Project a one-way change into another local region and its walking collision mesh.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/bollard/relay.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, physics, persistence, replication]
sources:
  - id: ids
    title: Shared reservations
    resource: https://github.com/smichea/osage/blob/main/crates/osage-world-module-api/src/lib.rs
  - id: sdk
    title: Two-process failure test
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/support/bollard.rs
generated: { by: "OpenAI/Codex", at: "2026-12-18T10:49:40Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Serve the same Grenelle bollard to SDK clients connected to two local Paris regions. Only the owner accepts detachment requests.

# Concepts

The owner holds the [private journal and outbox](paris-bollard-outbox.md). A separate atomic file publishes the stream identity and optional detachment. Each follower uses an independent receipt. The shared ledger verifies that the owner reserved the ID outside the follower's own blocks.[^ids]

# Architecture

Owner startup reconciles the public image with the committed event. While anchored, one sender can enqueue the irreversible change after the private save. A background thread replaces the publication and retries failed preparations every 100 ms. The neighbour polls at the same interval. After verifying the event it retains a copy across local write failures, installs the receipt, then signals the simulation through a single-assignment cell. Both background threads finish on success. A world system consumes the cell once before stroll, switching collision and discrete state together. Both realtime walking and the fixed two-substep schedule process stroll in Update before movement.

# Interfaces

Add `--visit-bollard-publish PUBLIC` to an owner using `--visit-bollard-store PRIVATE`. Start the neighbour with `--visit-bollard-follow PUBLIC RECEIPT` after publication. Both need the same manifest and shared ledger. See [visit setup](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/region-ids.md).

# Invariants

Check manifest and model against the admitted recipe and bind the stream to the remote reservation. Refuse a conflicting receipt, a regressed source at startup or a legacy winner with no tick at publication. The follower has no detachment action handler. An unavailable receipt leaves the running follower at its previous revision.

# Knowledge

D-510 compares the shared door transaction with single-owner delivery. Publication adds one file save per transition and one initial snapshot. The authority tick does no filesystem polling. The owner still saves its private journal synchronously.

# Reuse

Run the SDK fixture[^sdk] offline with the following command.

```sh
cargo test --offline -p osage-paris-server --test visit_region_ids bollard_relay_live -- --nocapture
```

On the flat fixture, the live retry took 434 ms and the owner crash case took 470 ms from releasing the publication obstruction until SDK observation, including a deliberate 220 ms local delay. The neighbour restarted in 60 and 71 ms respectively. After 86 identical steps the walker stopped 0.358 m before the anchored pivot, passed it by 0.819 m after delivery and by 0.801 m after restart in both branches. The logged ticks and SHA-256 digests identify individual events within each run. Each fresh ledger has its own namespace.

# Limits

Use trusted paths with atomic replacement and local file locking. Restrict writes to the publication to the owner. The follower needs a readable snapshot at startup and can remain stale during an outage. The [loopback TCP link](paris-bollard-link.md) can supply the same snapshot source. Request routing to another gateway, ownership transfer and multiple revisions remain open. A thread per endpoint is only intended for the single authored prop.

[^ids]: EntityIds::validate_shared_id checks the namespace, local blocks and durable reservation bound.
[^sdk]: Two local gateways use distinct door stores. The test obstructs both temporary save paths and kills the owner in one branch.
