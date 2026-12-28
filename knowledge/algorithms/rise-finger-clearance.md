---
type: Algorithm
title: Clear curled fingers before a supine palm plant
description: Infer the road plane from the received capsules and lift a low wrist using two-link inverse kinematics.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/recovery-view.js
licence: MIT OR Apache-2.0
status: draft
tags: [physics, animation, rendering]
sources:
  - id: links
    resource: https://theorangeduck.com/page/simple-two-joint
    title: Simple Two Joint Inverse Kinematics
generated: { by: "OpenAI/Codex", at: "2026-12-18T07:40:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A physical palm can clear the road while a curled thumb on the
displayed character passes through it. The two city bodies have
different reach and the current gait supplies the finger rotations.

# Idea

Bound each finger joint with a small sphere before placing the
palms for the push. Use the existing two-link arm solver[^links].

# Method

For a full face-up rise without full paired palm support, use the displayed
packet phase, including held poses. Take the minimum capsule bottom
over all 15 segments. For a capsule with centre height y, half-length
h, radius r and unit axis u, this is y − h |u.y| − r.

Skip wrists above the plane by more than 250 mm. Visit finger joints
including the thumb. Measure the greatest deficit using an 11 mm
radius on leaf joints and 14 mm elsewhere. Lift the wrist by the
positive deficit times one minus the paired palm support weight. This
keeps the correction active on alternating hands. Solve in
the incoming elbow plane with measured upper and lower arm lengths.
Retain wrist orientation and the local finger curl. Restore the
original pose after display.

## Supine entry before the rise

For a complete Free pose, require an independent finite street height
from the district actor. Compare the pelvis and chest centre heights
above that street with the two capsule radii. Use the larger absolute
error. Give full weight up to 10 mm and fade to zero by 80 mm with
a cubic smoothstep. Remove the bind rotation from the chest and
project its forward axis onto world up. Multiply by a smoothstep
from 0.5 to 0.9 of this projection. This is a geometric test. It
cannot distinguish rest from passing through the same configuration.

Use the street as the floor for this branch. Retain the positive
hand cap gap with the same fade to zero at 80 mm used at lift-off.
Scale the wrist displacement and elbow swivel angle by the weight.
Skip palm attachment. The [entry trial](../oracles/pedestrian-impact.md#arm-clearance-before-lift-off)
checks joint movement and skin depth across the change of floor source.

# Invariants

A common translation of all capsules leaves the correction unchanged.
The server pose, coarse path and later palm placement are independent.

# Cost

The rise scans 15 capsules. Free poses test two heights and
at most one chest rotation. Both paths visit up to two finger hierarchies. Only the
test samples deformed mesh vertices.

# Failure modes

The level support assumption requires a grounded rise. The estimated
plane follows a hovering or penetrating rig. Arm reach can limit
correction and a joint sphere can miss a skin vertex. A correction at
entry can move the displayed wrist relative to the final physical pose.

# Alternatives

Using a fixed road height fails on an elevated street. Testing all
skinned vertices during display adds work proportional to mesh size.

# Oracle

[Moving entry and visible contacts](../oracles/pedestrian-impact.md#moving-entry-and-visible-contacts)
compares both models and exercises elevated input.

# Reuse

Apply after the [display pose](road-display-pose.md) has mapped the
received joint centres to the visible skeleton.

[^links]: [Simple Two Joint Inverse Kinematics](https://theorangeduck.com/page/simple-two-joint).

## Alternating palm support

D-349 applies the [contact target principle](https://graphics.cs.wisc.edu/Papers/2002/KSG02/)
to the streamed pose. During the initial lift, add the physical
hand capsule's bottom clearance to the finger plane, tapering the
addition to zero over 80 mm and ticks 12 to 24. Without this, fingers
could drag on the road even as the incoming hand rose.

From tick 24, when paired palm weight is below 0.01, capture a hand
centre below 125 mm if the opposite centre is at least 80 mm higher.
Once a target exists the other side can enter below 150 mm. Compute
both decisions from the previous observation. Project the vector from
shoulder to hand onto the road and orient across the body by side.
Move the target 60 to 115 mm toward the shoulder according to reach.
The ordinary placement solver adds its 50 mm inward wrist offset.
Use an open palm and a fixed target orientation. Blend over six ticks
with an 18 mm arc. Above 40 mm of lift from capture or 60 mm horizontal
travel, ease out over six ticks with a 32 mm arc.

Keep at most two targets per visual instance. Derive the start tick
from packet tick minus displayed phase in solver ticks. Ignore redraws
and use the previous complete tick during a single held packet. Clear
targets on loss of detail, change of episode, reverse playback, a gap
above four ticks, a 450 mm jump from capture or paired support.
A late join can produce a different target from uninterrupted playback.

## Forearm clearance

D-350 and D-351 keep the wrist fixed after solving either kind of
supine plant. Project the elbow onto the shoulder to wrist axis.
The distance from elbow to projection is the radius of a circle
that preserves both link lengths. Project world up onto the plane
normal to the axis. Radius times projected up length is the maximum
height change from the circle centre. Invert the cosine to find the
two poles at the requested height, clamping to the attainable range.
Use a target height of 92 mm for the longer rig and 60 mm for the
shorter one. Leave a degenerate circle alone.

Bias the nearest turn toward the anatomical side over the first
18 mm of deficit. Fade the bias for alternate turns between 2.1
and 2.65 radians. Aim each link with its own shortest rotation
and restore the wrist orientation. This can leave residual overlap.
The server has no information about these visual offsets. The
[alternating trial](../oracles/pedestrian-impact.md#alternating-palm-support)
checks skin clearance and movement on the two profiles.

## Last paired support

On shorter arms, follow the existing shoulder adjustment with a
clavicle rotation toward world down before the two-link solve.
The axis is the cross product of the clavicle-to-shoulder vector
and down. Skip a degenerate axis or a missing clavicle. Scale
22 degrees by the short-arm factor, plant weight and smoothstep
over ticks 51–55 of the displayed pose. This preserves arm link
lengths and the adjusted clavicle radius. Restore the original
hierarchy with the other joints. The [release replay](../oracles/pedestrian-impact.md#release-under-load)
checks the lowest skin vertex, which can be a fingertip while
the palm is above the road.
