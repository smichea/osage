---
type: Algorithm
title: Viscous damping at road rig hinges
description: Resist relative hinge motion without changing the structural joint or its posture controller.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/road_vehicle/impact.rs
licence: MIT OR Apache-2.0
status: draft
tags: [physics, contact, suspension]
sources:
  - id: motor
    resource: https://docs.rs/rapier3d/0.36.1/rapier3d/dynamics/enum.MotorModel.html
    title: Rapier motor models
generated: { by: "OpenAI/Codex", at: "2026-12-17T08:58:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A quiet trunk can hide oscillating legs after a lateral impact.
A mechanical bearing dissipates energy when adjacent parts rotate
relative to one another. A falling assembly should retain common motion.

# Idea

Attach a zero-speed force-based motor [^motor] in parallel with each
hinge. Its continuous torque law is −cω where ω is relative angular
speed on the free axis and c is the coefficient in N m s/rad.

# Method

Reject nonfinite and negative coefficients before removing existing
drag constraints. Visit parts with a parent and exactly one angular
range different from [0, 0]. For each body compute the local joint
orientation as its inverse bind rotation times the authored joint
rotation. Use these frames on a new joint with no locked axes and
enable only the free axis velocity motor. Store the handles separately.
For zero, skip insertion and still return the number of eligible hinges.

# Invariants

Changing drag leaves structural limits, [branch motors](hanging-ragdoll-branches.md)
and [posture drives](road-posture-release.md) intact. Removing a posture
drive leaves mechanical damping active. The default adds no drag.

# Cost

Configuration scans the rig once. Each active hinge adds one joint
handle and a velocity constraint at every substep.

# Failure modes

Other active motors on the same axis contribute additional torque.
The same coefficient can overdamp lighter limbs. Clearing the setting
during a fall cannot undo earlier impulses.

# Alternatives

Body damping also slows common rotation. Sharing structural motor
settings can overwrite the coefficients needed when a branch hangs.

# Oracle

The [quadruped trial](../oracles/quadruped-side.md) measures settling
and compares a set-then-clear cycle to the original trajectory.

# Reuse

Call RoadImpact::set_hinge_damping on the [road scene](../modules/paris-road-impact.md)
when the rig requires mechanical resistance.

[^motor]: [Rapier motor models](https://docs.rs/rapier3d/0.36.1/rapier3d/dynamics/enum.MotorModel.html).
