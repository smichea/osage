---
type: Algorithm
title: Refreshing stationary transforms
description: Stagger optional pose updates by public ID without changing simulation ticks or eligibility.
resource: https://github.com/smichea/osage/blob/main/crates/osage-server/src/region.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [networking, replication, region]
sources:
  - id: godot
    title: Godot MultiplayerSynchronizer
    resource: https://docs.godotengine.org/en/stable/classes/class_multiplayersynchronizer.html
  - id: unity
    title: Netcode for GameObjects NetworkTransform
    resource: https://mp-docs.dl.it.unity3d.com/netcode/current/components/networktransform/
  - id: osage
    title: Osage spatial replication membership
    resource: https://github.com/smichea/osage/blob/main/knowledge/algorithms/spatial-membership.md
generated: { by: "OpenAI/Codex", at: "2026-12-20T19:19:35Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->


# Problem

A region publishes changes immediately and makes a periodic repair
pass over every public transform. A stationary person can wait a
second without an update. A walking client that refuses to integrate
across a long silence then loses the first step. Whether the step
counts can depend on the admission time relative to that repair pass.

# Idea

Add a periodic option[^godot] to selected bodies. Spread requests
across the interval by public replica ID[^unity]. Preserve the normal
publication path and its [membership checks](spatial-membership.md)[^osage].

# Method

For a body with period N, a positive number of region ticks, also
offer its current Transform when `tick % N == id % N`. Combine this
condition with change detection and the usual keyframe using logical
OR. A change on a refresh tick still gives one candidate. A matching
slot says nothing about a pending departure. Other volatile fields
retain their original rules.

Apply the same test to the
[budgeted publisher](https://github.com/smichea/osage/blob/main/crates/osage-server/src/region/state_budget.rs).
Queue only the component key if credit is short. Charge the ordinary
encoded value and reuse the existing priority and age rules. Removing
the marker stops future optional offers. It does not recall a value
already owed under the budget.

# Invariants

A tick slot cannot authorize a reader. A same-tick revocation still
wins. The publisher reads the transform without changing its Bevy
change tick. An unmarked entity follows the original cadence.
There is no new wire field.

# Cost

One optional component read per public body. Two integer remainders
for a marked unchanged transform outside a keyframe. For M consecutive
IDs with a shared period, the extra candidates per non-keyframe update
are bounded by ceil(M / N). Arbitrary IDs can cluster. Every accepted
refresh incurs normal serialization and receive costs.

# Failure modes

The period bounds eligibility only. Budget pressure, transport loss
and replacement can still lengthen the received interval. A shorter
period can also reduce service for unrelated data in a crowded view.
Do not infer consent or a motion guarantee from receipt of a refresh.

# Alternatives

The one-second repair alone has the lowest idle cost here. Repeating
every tick is the robust control on an ordered, uncongested link.
Expanding the SDK's gap limit also joins uncertain movements. D-985
keeps the conservative gap limit and lets worlds pay for additional
refreshes only where needed.

# Oracle

Run `cargo test -p osage-server --lib stationary_transform_refresh`
and `npm test`. On 20 December 2026 the scoped test used both the
ordinary and budgeted paths with sufficient credit. For 512 stationary
bodies over 30 updates the full-rate reference is 15,360 values.
The normal keyframe gives 512. The five-tick policy gave 3,482,
including the keyframe. Other ticks each contained 102 or 103
transforms. The test removes an audience and a marker, changes a
different position outside its slot and checks the original change
tick while stationary. The SDK test starts a 17 mm step after nine
ticks. At 25 of 30 offsets the one-second repair left a gap beyond
the five-tick limit. Both shorter periods preserved all 30 starts.
See the [walking comparison](../oracles/walking-crowd.md#walking-decisions-20-december-2026)
for moving traffic and the original failures.

# Reuse

Insert `TransformRefresh(NonZeroU32::new(n).unwrap())` with
`Replicated` and `Transform`. Choose N for the motion receiver and
bandwidth budget. The [walking sampler](walking-poses.md) takes
`maxGapTicks` in the same units. Keep the scope of any private role
separate from its visual presence.

[^godot]: [Godot MultiplayerSynchronizer](https://docs.godotengine.org/en/stable/classes/class_multiplayersynchronizer.html).
[^unity]: [Netcode for GameObjects NetworkTransform](https://mp-docs.dl.it.unity3d.com/netcode/current/components/networktransform/).
[^osage]: [Osage spatial replication membership](https://github.com/smichea/osage/blob/main/knowledge/algorithms/spatial-membership.md).
