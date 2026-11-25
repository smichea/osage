---
type: Algorithm
title: Steering a stride while preserving chest orientation
description: Uses the existing walk and jog in different travel directions and distributes the compensating twist over three spine joints.
resource: https://github.com/smichea/osage/blob/main/crates/osage-humans/src/stride_heading.rs
licence: MIT OR Apache-2.0
status: draft
tags: [animation, locomotion, skeleton]
sources:
  - id: design
    title: Osage stride heading and signed cadence (D-245 and D-246)
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md
generated: { by: "OpenAI/Codex", at: "2026-11-25T04:45:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A walker can travel sideways while its upper body continues to face someone. A forward clip played at the correct speed still drags each low foot sideways if the legs keep facing forwards.

# Idea

Turn the gait into its actual travel direction and unwind the same angle up the spine. The head and shoulders can retain their original animated rotations. The controller owns the actor transform.[^design]

# Method

Transform the displayed horizontal velocity into the actor frame. Behind the body, reverse the clip clock and steer its nominal forward axis in the opposite direction to travel. Near a perpendicular direction, keep the last clock sign within a band of 15% of speed. Limit the change in leg heading to one revolution per second. After Bevy samples the pose, rotate the visual armature about the actor’s up axis. Each of three successive spine joints takes back one third of the turn. Express that rotation about the up axis in the original parent frame of each joint. Restore the four original local rotations before sampling the next frame. Rotate the [planned contact offsets](/algorithms/cyclic-foot-contact.md) with the legs before the [foot solver](/algorithms/forefoot-plant.md) checks world support. While the legs turn around a low planned foot, take its most recently displayed position as the pivot and keep its world anchor within one leg length of the planned position until it lifts. Release that extra correction during swing at up to two leg lengths per second. The knee and ankle solve still enforce the geometric reach.

# Invariants

The actor keeps its position and heading. At the upper chest the four steering rotations sum to zero about the same axis. The clip still supplies the underlying chest pose, and may change it every frame. Joint translations and segment lengths are preserved by the steering rotations.

# Cost

Four joint rotations and their parent transforms per steered skeleton per frame. Parent transforms are evaluated along their respective ancestor paths. A forward or backward straight gait skips these joint queries once its steering angle reaches zero.

# Failure modes

The installed human rigs have three named spine joints. A skeleton with other joint names needs its own binding. At a fast change of travel direction the legs can lag behind. The upper torso can twist through a large angle in a pure sideways walk. This procedure uses the rhythm and shape of the authored longitudinal clip, including its original arm swing.

# Alternatives

A model with authored side steps can blend directional clips together. That approach can reproduce a distinct side-stepping rhythm and leg placement and depends on having those clips for the model.

# Oracle

The skeletal test turns right, left and diagonally under a rotated parent, checks each share of the turn, the upper chest on each intermediate frame and restoration on removal. In the [Ville-Paris replay](https://github.com/smichea/osage/blob/main/worlds/ville-paris/examples/pedestrian_stride.rs), use `--travel-angle 90 --planned --curb --soles`. Repeat with `--unsteered` for the same travel, heading and clip clocks. The CSV includes both feet and the world quaternion of the upper chest. On successive low samples, multiply horizontal foot displacement in metres by 60 to get slip in m/s. For corresponding unit chest quaternions, twice the arccosine of the absolute dot product is their angular difference.

# Reuse

Attach `StrideHeading` to a human and update it from the displayed world velocity and previous pace via `StrideHeading::from_velocity`. Divide the returned signed speed by the calibrated ground speed of the selected clip. Set the heading to its default to turn the legs back towards the body.

[^design]: [Osage decision log](https://github.com/smichea/osage/blob/main/design/decisions.md).
