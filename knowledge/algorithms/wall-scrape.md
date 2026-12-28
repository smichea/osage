---
type: Algorithm
title: Continuous wall scrape on a vehicle
description: Drive a friction layer from loaded hull contacts against fixed walls.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/road_vehicle.rs
licence: MIT OR Apache-2.0
status: draft
tags: [physics, audio, paris, road]
sources:
  - id: foley
    title: FoleyAutomatic, van den Doel, Kry and Pai (2001)
    resource: https://doi.org/10.1145/383259.383322
  - id: rapier
    title: Rapier 3D 0.36.1 ContactData
    resource: https://docs.rs/rapier3d/0.36.1/rapier3d/geometry/struct.ContactData.html
generated: { by: "OpenAI/Codex", at: "2026-12-16T21:06:31Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A vehicle can slide along a wall after the impact. Speed alone cannot
distinguish this from parallel travel clear of the wall.

# Idea

Comparison plan, 2026-12-16. Reuse the friction excitation principle
from FoleyAutomatic[^foley] and the independent seeded noise stream
of [tyre scrub](tyre-scrub.md). The existing material impact has a
decaying scuff. Retriggering it on every solver tick adds new attacks
to a sustained slide. Instead drive one broad friction band in the
existing car. Compare against identical motion with the scrape muted.

# Method

At the solved hull anchor compute linear plus rotational velocity and
remove the projection along the wall normal. Suppress tangential speeds
under 0.02 m/s. Multiply speed by positive normal impulse[^rapier] and
the manifold friction coefficient to estimate sliding work at the Coulomb
limit. Sum every substep contribution divided by the full 60 Hz interval.

Pass the resulting watts to Car::set_wall_power_w. Model the installed
wall as limestone against steel. The existing scuff band takes the softer
hardness 0.7, giving 3,020 Hz with Q 0.9. Tyres retain their separate
1,200 Hz band with Q 14. Both use a 15 ms envelope on the square root
of the power fraction capped at 40 kW. The wall source has its own seed.
Neither noise generator advances the powertrain or rolling stream.

# Invariants

Only the hull and explicitly installed wall colliders contribute.
No extra voice slot. The input clears every tick.

# Cost

Scan solved hull pairs when walls exist. One additional band while active.

# Failure modes

Post-solve speed misses sliding arrested within the step. The magnitude
product approximates work when the slip direction changes. Wall material
and chassis finish need calibration against recordings.

# Alternatives

Normal load alone would excite a resting car. Lateral tyre slip also
occurs in open turns.

# Oracle

The [finite wall trial](../oracles/paris-tunnel-drive.md#sliding-along-a-finite-wall) requires identical samples before contact and after release, a measurable
difference during a glancing pass, and zero input for an unobstructed
control. Check the same control in native and browser playback.

# Reuse

Keep the excitation on the chassis clock and hold the last accepted
sample until the existing vehicle timeout.

[^foley]: [FoleyAutomatic](https://doi.org/10.1145/383259.383322).
[^rapier]: [Rapier ContactData](https://docs.rs/rapier3d/0.36.1/rapier3d/geometry/struct.ContactData.html).

## Solver comparison, 2026-12-16

The initial glancing trial produced zero at every tick despite a loaded
contact and decreasing speed. Rapier 0.36.1 uses Simplified friction by
default. Its twist solver shares a tangent constraint across up to four
contacts and writes the final warm-start value back to each. Summing
those copies would count the constraint several times. Preserve the
vehicle solver and use the manifold friction coefficient times each
normal impulse as a sliding impulse estimate. Suppress speeds below
0.02 m/s to reject resting jitter. This is a Coulomb limit proxy.
Check independent zero slip and normal-only motion, finite wall contact
and an open pass. Do not equate this estimate to exact energy loss.
