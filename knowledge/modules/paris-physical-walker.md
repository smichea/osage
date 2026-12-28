---
type: Module
title: Paris physical walker presentation
description: Apply solved body poses to the existing native human skeleton for the current frame.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/native/src/net/physical.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, animation, physics, bevy]
generated: { by: "OpenAI/Codex", at: "2026-12-18T02:39:21Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Show a physical remote pedestrian with the body, hair, outfit and replicated identity already chosen by the [native client](paris-native.md).

# Concepts

The actor transform still follows the walk replica. The server supplies a solved pelvis and, for nearby observers, an optional set of fourteen additional rigid bodies.

# Architecture

The network plugin loads a [human motion](paris-human-motion.md) binding for each installed body at startup. In PostUpdate, after animation, steering and foot planting, a system resolves the armature entity and named bones from the existing Skeleton. It changes their local transforms before hierarchy propagation. The actor transform stays untouched. Matched and held poses keep the local animated rotations below the physical palms.

# Interfaces

Build osage-paris-native with road-animation. The [replication wrapper](paris-impact-replica.md) provides the two volatile types. Without the root type or a complete skeleton the ordinary human animation continues.

# Invariants

Save every changed local transform. Restore it in First on the next frame before ordinary gait processing. A missing root ends the override. Entity removal between frames is allowed.

# Knowledge

[Applying a solved skeleton below an interpolated actor](../algorithms/road-display-pose.md) describes the coordinate conversion and the detailed and distant paths.

# Reuse

The same [human skeleton](osage-humans.md) drives all skinned parts. The client never takes physics authority.

# Limits

The physical override uses the latest matching frame or a single held pair during recovery. It has no separate interpolation buffer. Distant limbs follow the underlying authored motion. The renderer does not derive their individual trajectories from the pelvis.

## Short detail gaps on the native client

Review on 2026-12-16 before implementation. The [browser comparison](grenelle-recovery-view.md#short-gaps-in-recovery-detail)
applies to the same 30 Hz regional snapshots. Its review of
[buffered snapshot interpolation](https://gafferongames.com/post/snapshot_interpolation/)
and [Godot interpolation](https://docs.godotengine.org/en/stable/tutorials/physics/interpolation/physics_interpolation_introduction.html)
remains current for this trace. The browser's single-interval hold is
the relevant open-source baseline when complete updates must take effect
immediately. The native exact-tick path currently exposes gait below the
pelvis on three of the 75 recovery samples.

Target zero such frames on the same solid-wall recording and identical
transforms on exact pairs. Check that the held pair is still in scope
and belongs to the same rendered actor. Recompute the armature against
its current parent each draw. Require no hold beyond two solver ticks
or after the companion leaves. Measure the largest pelvis offset and
count stale samples separately from fresh ones. The added cost is one
validated pair per visible detailed walker and a repeated pose solve
on the affected draws.

The [native selector](https://github.com/smichea/osage/blob/main/worlds/paris/native/src/net/recovery.rs)
keeps the previous validated root, companion ID and 196 body bytes under
the rendered Bevy entity. A current pair wins immediately. On a rise
or cooldown exactly two solver ticks later the same companion must
still expose the same bytes at the old tick. Reapply the complete old
pair under the current parent. Never combine ticks. Repeated draws cannot
extend the hold. Missing actors, rigs and roots lose their history
when the draw rebuilds the active set.

In the 2026-12-16 [solid-wall replay](../oracles/pedestrian-impact.md#solid-wall-and-patrol-return)
the native SDK received 215 roots for each body trial. Both bindings
displayed 72 current recovery pairs unchanged and held frames 0, 15 and
45. Maximum pelvis offset from the current root was 35.53 mm. The six
controls at each gap removed the companion, changed its ID, changed the
payload, extended the gap, changed the walker and left recovery. Each
returned to the coarse pose. These are transform checks with a moving
parent and identity local input. GPU output and latency remain unmeasured.

```sh
OSAGE_WALL_VIEW="$OUT/wall.json" cargo test --release -p osage-paris-native --features road-animation --bin paris net::recovery -- --include-ignored --nocapture
```

## Stationary free detail gaps

Apply the same [stationary criterion](grenelle-recovery-view.md#stationary-free-pose-before-recovery)
as the browser to the previous validated pair. The camera remains
unarmed by a Free packet. Retain the identity, payload, time and
visibility checks above. Reject movement of 1 mm or a quaternion
component change of 0.001. The solid-wall trial with both skeletons
gave 39 additional stationary holds per skeleton, 72 current
recovery pairs and the same three recovery holds. The maximum
pelvis offset across all holds in this replay was 33.25 mm or less.
Every held transform matched the complete old pair under the current
parent, including on repeated draws.
