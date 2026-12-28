---
type: Algorithm
title: Right a four-legged machine from a flank
description: Fold sagittal hinges and pivot about the lower feet before extending into a standing pose.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/road_vehicle/impact/recovery/quadruped.rs
licence: MIT OR Apache-2.0
status: draft
tags: [physics, recovery, contact]
sources:
  - id: cheetah
    resource: https://github.com/mit-biomimetics/Cheetah-Software/blob/master/user/MIT_Controller/FSM_States/FSM_State_RecoveryStand.cpp
    title: MIT Cheetah RecoveryStand
generated: { by: "OpenAI/Codex", at: "2026-12-18T04:20:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A side impact leaves the nine-part machine on its flank with
the legs pointing towards the car. A straight-leg pivot can
move the trunk through the hull.

# Idea

Separate preparation, roll and extension as in the staged
Cheetah controller [^cheetah]. Use kinematic targets for this
eight-hinge profile. Shorten the lever arm before rolling.

# Method

Use the trunk change from bind to recover heading and identify
the lower pair of feet. For the front leg let A be the hip to
knee vector and B the knee to distal cap centre vector. Rotate
B by minus the desired knee flexion about X and add A to get V.
The hip turn is asin(−(A+B).z / |V|) − atan2(−V.z, −V.y).
This preserves the cap's longitudinal position. Reverse both
turns on the rear legs.

At 60 Hz ease from solved local rotations to 60° of knee flexion
over 36 ticks. Rotate to the upright heading over the next 54.
Translate the trunk by the difference between the initial and
current rotated hip-to-cap offsets including the hip position
relative to the trunk. During the final 30 ticks extend the legs
with the same hip solve. Rebuild centres from shared anchors
and set the lowest capsule on the road at each tick.

# Invariants

Frame zero preserves the solved transforms. Check moving
capsules against the current hull, fixed walls and the
[predicted hull](recovery-chassis-forecast.md) through cooldown. Probe the
road under low endpoints and require the host to reserve the
sequence. On rejection leave the scene intact. Share the
[human recovery clock](../modules/paris-road-recovery.md)
and 30-tick cooldown.

# Cost

Up to eight paths, 120 intervals and nine parts per path.
Keep one candidate at a time. Try zero preparation shift first,
then 20 mm increments away from the feet up to 140 mm.

# Failure modes

Only level roads and a nearly horizontal trunk on its flank are
supported. The caller must protect the path from moving obstacles.
The roll prescribes root motion without solving actuator torques.
The trunk can slide during preparation. Cap centre drift does
not measure sliding of material points on a rounded foot.

# Alternatives

With extended knees the rig has to travel farther towards the
hull. Reducing the pivot translation lets the feet slide.
The [side trial](../oracles/quadruped-side.md) compares both.

# Oracle

Replay both sides, five velocities and ten offsets. Check the
four contacts, live hull, hinge limits, root steps and cooldown.

# Reuse

Call RoadImpact::try_right_machine with the exact machine
profile. The callback receives the stance and full path.
After cooldown the stance can start a [reserved crawl](quadruped-stride.md).
Other limb proportions require a fresh reach and limit check.

[^cheetah]: [MIT Cheetah RecoveryStand](https://github.com/mit-biomimetics/Cheetah-Software/blob/master/user/MIT_Controller/FSM_States/FSM_State_RecoveryStand.cpp).
