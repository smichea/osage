---
type: Algorithm
title: Starting a patrol after recovery
description: Limit the first walking speeds and turn from the landing heading towards the route.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/passers.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, pedestrians, recovery]
sources:
  - id: crowd
    title: DetourCrowd acceleration and speed limits
    resource: https://recastnav.com/structdtCrowdAgentParams.html
generated: { by: "OpenAI/Codex", at: "2026-12-18T04:57:41Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A recovered patrol can face away from its route. Snapping to the
first velocity rotates the whole actor in one tick.

# Idea

Use an acceleration budget [^crowd] to bound the requests entering
the [pedestrian search](pedestrian-encounters.md). Turn separately
so a retreating route does not start with a backwards leap.

# Method

After cooldown clear the old gait and set its restart flag.
At rest, turn in place while the next corner is over 45° away.
Otherwise cap the requested horizontal step at
(previous accepted speed + 9 m/s² × dt) × dt. Sample alternative
directions and apply signals as usual. Turn towards the accepted
velocity by at most 240°/s along the shorter arc. Once aligned at
walking speed, return to ordinary patrol steering.

The district client uses [alternating support](recovery-pivot.md) during a stationary turn after cooldown.

# Invariants

Only a successful recovery enables the ramp. No postprocessing
moves the chosen endpoint. Stops can be immediate. Record only
the distance actually travelled for the next physical handoff.

# Cost

One flag per gait, constant work per restarting pedestrian and
the usual candidate count. The reference route loses 97.5 mm
of travel in its first second.

# Failure modes

The limit applies to requested speed growth. Avoidance can change
velocity direction abruptly. A turn in place can slide the soles.
The rates are tuned on a level route and do not model joint forces.

# Alternatives

DetourCrowd exposes maximum acceleration and speed [^crowd].
Filtering the chosen velocity afterwards would require another
clearance check. Immediate alignment costs less travel time.

# Oracle

See the [restart replay](../oracles/pedestrian-impact.md#first-steps-after-cooldown).

# Reuse

Keep the return corners when resetting gait history. Use the same
time step for the request, collision checks and heading update.

[^crowd]: [DetourCrowd agent parameters](https://recastnav.com/structdtCrowdAgentParams.html).
