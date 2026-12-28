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
    title: Osage stride heading and signed cadence (D-254 and D-255)
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md
generated: { by: "OpenAI/Codex", at: "2026-12-16T19:52:53Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A walker can travel sideways while its upper body continues to face someone. A forward clip played at the correct speed still drags each low foot sideways if the legs keep facing forwards.

# Idea

Turn the gait into its actual travel direction and unwind the same angle up the spine. The head and shoulders can retain their original animated rotations. The controller owns the actor transform.[^design]

# Method

Transform the displayed horizontal velocity into the actor frame. Behind the body, reverse the clip clock and steer its nominal forward axis in the opposite direction to travel. Near a perpendicular direction, keep the last clock sign within a band of 15% of speed. Limit the change in leg heading to one revolution per second. After Bevy samples the pose, rotate the visual armature about the actor’s up axis. Each of three successive spine joints takes back one third of the turn. Express that rotation about the up axis in the original parent frame of each joint. Restore the four original local rotations before sampling the next frame. Rotate the [planned contact offsets](/algorithms/cyclic-foot-contact.md) with the legs before the [foot solver](/algorithms/forefoot-plant.md) checks world support. While the legs turn around a low planned foot, take its most recently displayed position as the pivot and keep its world anchor within one leg length of the planned position until it lifts. Release that extra correction during swing at up to two leg lengths per second. The knee and ankle solve still enforce the geometric reach.

The [regional browser](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/district-walkers.js)
uses the visual body and three spine joints after the mixer. Undo these
rotations before the next sample, including unchanged animation tracks.
Only recent bounded motion supplies a direction. Fade the target to zero
over the first 15% of speed behind the lateral axis. Stop and stale poses
also unwind at up to one revolution per second. Physical poses bypass
steering. The [lateral trial](../oracles/pedestrian-impact.md#lateral-player-travel)
covers the two installed bodies.

# Invariants

The actor keeps its position and heading. At the upper chest the four steering rotations sum to zero about the same axis. The clip still supplies the underlying chest pose, and may change it every frame. Joint translations and segment lengths are preserved by the steering rotations.

# Cost

Four joint rotations and their parent transforms per steered skeleton per frame. Parent transforms are evaluated along their respective ancestor paths. A forward or backward straight gait skips these joint queries once its steering angle reaches zero.

# Failure modes

The installed human rigs have three named spine joints. A skeleton with other joint names needs its own binding. At a fast change of travel direction the legs can lag behind. The upper torso can twist through a large angle in a pure sideways walk. This procedure uses the rhythm and shape of the authored longitudinal clip, including its original arm swing.

# Alternatives

A model with authored side steps can blend directional clips together. That approach can reproduce a distinct side-stepping rhythm and leg placement and depends on having those clips for the model.

## Regional browser comparison plan, 2026-12-16

[Orientation Warping in UE 5.9](https://dev.epicgames.com/documentation/en-us/unreal-engine/pose-warping-in-unreal-engine)
describes steering the lower body using the locomotion angle and distributing
twist along the spine. The browser has forward loops and received translations,
without a foot IK graph. The closest reproducible reference is Osage's open
[Bevy implementation](https://github.com/smichea/osage/blob/main/crates/osage-humans/src/stride_heading.rs)
at D-255, with the same three spine joints and a one-revolution-per-second
limit. Reuse its forward and lateral steering, preserving regional heel parity.
Reversing the clock needs a separate contact calibration. Limit the turn
to a quarter circle each way and return to neutral for backward travel.

Compare D-276 with and without steering on the unrotated mixed capture at
30, 60 and 120 Hz. Target lower p95 shoe displacement under 60 mm, unchanged
chest orientation, packet poses and nine matched heels within 50 ms.
This isolates the browser adaptation. The native solver includes foot
planting and uses different clocks, so this cannot rank it against Bevy.

# Oracle

The skeletal test turns right, left and diagonally under a rotated parent, checks each share of the turn, the upper chest on each intermediate frame and restoration on removal. In the [Ville-Paris replay](https://github.com/smichea/osage/blob/main/worlds/ville-paris/examples/pedestrian_stride.rs), use `--travel-angle 90 --planned --curb --soles`. Repeat with `--unsteered` for the same travel, heading and clip clocks. The CSV includes both feet and the world quaternion of the upper chest. On successive low samples, multiply horizontal foot displacement in metres by 60 to get slip in m/s. For corresponding unit chest quaternions, twice the arccosine of the absolute dot product is their angular difference.

# Reuse

Attach `StrideHeading` to a human and update it from the displayed world velocity and previous pace via `StrideHeading::from_velocity`. Divide the returned signed speed by the calibrated ground speed of the selected clip. Set the heading to its default to turn the legs back towards the body.

[^design]: [Osage decision log](https://github.com/smichea/osage/blob/main/design/decisions.md).
