---
type: Algorithm
title: Resolving contact between walkers in different regions
description: Combine paired observations from the same movement substep and commit each geometric transition once.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/contact/mod.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, region, walking, contact]
sources:
  - id: local
    title: Two moving Paris walkers on one region
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/walker-contact.md
generated: { by: "OpenAI/Codex", at: "2026-12-11T08:51:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Two gateways can show the same actor. A pose visible on a gateway may originate in another simulator or describe an earlier tick. Pairing such poses can create a contact that neither walker experienced.[^local]

# Idea

Collect both walkers at the end of the same numbered movement substep. Commit each transition together with the revisions for both actors. Publish that commit to both gateways.

# Method

Order the pair by stable entity ID. Bind its journal to the manifest, allocator ledger and released clock. In each simulator, capture feet, velocity and radius immediately after each of the two movement substeps. Seal the two observations after the tick completes. Track the observing process generation and the body's ownership epoch. For each consecutive substep, measure the shortest distance between the vertical centre segments of the upright capsules. Each segment extends from feet plus radius to feet plus standing height minus radius. Contact occurs when this distance is at most the sum of the radii.

When a walker transfers, its coordinator certifies the simulator and ownership epoch at the sampled tick. The new simulator can submit its own observations. The region currently owning the smaller ID decides the transition, including any pending observations from its predecessor. A known outside-to-inside transition opens an episode identified by the allocator namespace, both IDs and the first overlapping substep. A known exit closes the same episode. A journal transaction persists the edge, both revisions and the consumed observation watermarks. A gateway publishes those values as a reliable component on its global world entity.

# Invariants

A body contributes at most one observation per numbered substep. Both revisions advance together and only on a measured edge. Missing evidence makes the geometry unknown. The first complete sample after a gap establishes the new baseline.

# Cost

The journal handles one configured pair. Its public window holds the latest 32 edges. Each body buffers up to 128 unmatched substeps of pose data. Local file locks, durable writes and the wait for the other region contribute to tick time.

# Failure modes

A slow peer leaves the live projection waiting with its last decided watermark. A process restart invalidates its previous write lease. Previously sealed evidence survives and can complete a decision after restart. When the pending window fills, subsequent samples are represented by a missing interval until space becomes available. An actor's departure can leave a historical beginning without a measured end.

# Alternatives

A single-region observer can read both ECS transforms directly. Its two real walkers provide the control for the distributed trial.

# Oracle

Three processes run the two individual walkers and an independent two-player control. Both public SDKs report the same contact edges. A perpendicular offset tests a near miss. Separate trials cover a missing walker and solver loss on each side of the first commit. [SDK trial](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/support/contact_trial.rs)

# Reuse

Use with a fixed Paris walk, a shared local journal and an operator-released clock. The measured result is geometric overlap. Collision impulses, neighbour discovery and distributed sporting scores require additional mechanisms. [Walker handoff](/algorithms/walker-handoff.md)

[^local]: [Single-region capsule reference](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/walker-contact.md).
