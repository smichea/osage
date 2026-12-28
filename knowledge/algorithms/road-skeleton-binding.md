---
type: Algorithm
title: Binding a detailed skeleton to a reduced physical rig
description: Reconstruct shared joint anchors from sampled rotations and map solved centres back to local bone transforms.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/road_vehicle/impact/animation.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, animation, physics, gltf]
sources:
  - id: q12
    resource: https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#q12--articulated-contact-ragdoll-and-recovery
    title: Articulated contact, ragdoll and recovery
generated: { by: "OpenAI/Codex", at: "2026-12-16T12:19:41Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A visual skeleton may have extra spine, clavicle or finger bones and different proportions from the rigid collision profile [^q12]. Using every sampled centre independently can open the physical joints.

# Idea

Transfer rotation changes from the model bind pose. Preserve the pelvis placement and use the physical anchors to position all descendants.

# Method

Compose sampled local transforms in parent-first order. Convert each mapped bone rotation to a change relative to its model bind rotation and apply the actor heading. For each child express that change relative to its physical parent in the joint frame. Choose the shorter quaternion sign. Clamp each vector component to the sine of the corresponding half-angle bounds and reconstruct the nonnegative scalar component.

Place the child so its rotated bind-anchor offset ends at the parent anchor. Pass both frames to [animation activation](animated-ragdoll.md) to seed velocities.

For the inverse mapping, recover the change from each solved rotation and its physical bind orientation. Apply that change to the model bone’s offset from the bind centre and translate by the solved centre. Express this transform relative to the already reconstructed visual parent.

# Invariants

Both sides of a physical anchor coincide in each projected frame. A full composition of the reconstructed hierarchy recovers the solved centres and orientations for every mapped bone.

# Cost

Sampling uses a binary search per track and one traversal of the visual tree. Each mapping is linear in the number of bodies and bones.

# Failure modes

A changed parent mapping invalidates the profile. A non-rigid scale would change the anchor lengths. Clamping independent angular components cannot enforce an arbitrary coupled swing envelope. The physical solver retains the authored limits.

# Alternatives

Using visual node indices across files would silently misbind different node orders. Copying physical orientations directly to local bone rotations would apply the parent rotation twice.

# Oracle

The [walking clip trial](../oracles/pedestrian-impact.md#walking-clip) checks the loop boundary, relative motion, anchor gaps and reconstructed hierarchy during contact and recovery.

# Reuse

[Paris human motion](../modules/paris-human-motion.md) exposes both directions without requiring a renderer.

[^q12]: [Articulated contact, ragdoll and recovery](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#q12--articulated-contact-ragdoll-and-recovery).
