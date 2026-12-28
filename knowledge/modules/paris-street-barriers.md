---
type: Module
title: Static street barriers
description: Sweep a pedestrian disc against oriented footprints in the Paris walk header.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/walk/street.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, navigation, physics]
generated: { by: "OpenAI/Codex", at: "2026-12-17T18:24:14Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Keep a pedestrian out of thin fixtures even on fully supported ground.

# Concepts

The grid supplies floor support. An optional list of horizontal
rectangles describes standing obstacles on that floor.

# Architecture

Share the immutable list across radius profiles. Reject distant boxes
using a bound about the start point. Project the pedestrian and panel
to one common base height and reuse the [finite panel sweep](../algorithms/hinged-door-contact.md)
at zero opening angle. Shorten the stride along its original line at
each hit. Leave 0.1 mm before contact for rounding on the S6 street.

At first contact, find the closest point of the footprint by clamping
the local horizontal coordinates. Use the outward direction from there
to remove the inward part of the unused stride. Clip the projected
remainder and then the published chord against all footprints.
Adding a tangent to a large world coordinate can round the endpoint
into the face. Before clipping, add up to twice f32 epsilon times the
largest absolute horizontal stop coordinate (at least one metre) along
the outward normal. Cap the correction at the removed inward component
so the remainder cannot grow in exact arithmetic.
Validate the chord on the height grid. Axis retries retain straight
sweeps. Route edges are never projected.

# Interfaces

Each entry in the walk header's optional street_barriers array gives
start (XZ midpoint of the first edge), width along local +X, depth
centred on local Z in metres and yaw_deg about +Y. Use 30 cm for
visitors and the configured collision radius for each patrol.

# Invariants

Check standing positions and the full segment even on cached flat
cells. Shortcuts and route edges must pass without clipping. Movement
may stop early and still needs support up to its actual destination.

# Knowledge

[Passy comparison and measurements](../oracles/grenelle-route-geometry.md#passy-server-barriers)
cover repeated pushes. The synthetic flat grid test also covers
routing, long strides, escape and a narrower pedestrian.

# Reuse

[Passy extraction](grenelle-passy-access.md#server-obstacle-comparison)
fits the footprints from the browser contact geometry.

# Limits

Linear scan per query for a short list. A second floor and overhangs
need separate treatment. The server projects once and stops at a second
contact. It checks the straight chord between published positions too.
Browser retries cover shop walls and the upright faces of street
fixtures. The [post trial](../oracles/grenelle-route-geometry.md#passy-post-corners)
covers approaches from both sides with an outward component or offset.
It does not cover every input direction or every radius.

## Sliding comparison

Reviewed 2026-12-17. [Rapier's JavaScript 0.21 character controller](https://rapier.rs/docs/user_guides/javascript/character_controller/)
casts the character shape and slides it along obstacles. Use the actual
browser walker as the reference for Passy. D-368 clips to first contact
and can discard the along-wall part of each subsequent stride. A full
triangle controller would require a second scene on the grid server.
Instead project the unspent displacement onto the tangent at the
nearest point of the oriented rectangle, then sweep once more. Keep
the original straight sweep for routes. Reject unsupported shortcuts
and limit motion to the input length. Compare 100 identical diagonal
steps from the shop target in both directions. Target less than 3 cm
of endpoint error against Rapier and retain the frontal stop bounds.

The browser baseline also stalls. It moves only 0.60135 and 0.68716 m
along the face for 1.4 m of requested tangent travel. Compare each
controller to the analytic planar slide too. Require at least 1.35 m
and retry a blocked browser stride along the wall using the same Rapier
controller and colliders. Preserve the support and agreement checks.

## Post comparison

Reviewed 2026-12-17 against the Rapier controller reference above
and the D-369 server sweep. A post has a short face and a changing
contact normal around each corner. Retrying with a fixed wall normal
can trap the pedestrian after the first step. Compare the unmodified
D-369 browser and a contact-by-contact retry with the native grid
trace on the same 60 Hz input. Cover both longitudinal approaches to
each base, turning away from the road. Measure maximum horizontal
disagreement over every step, supported travel and passage beyond the
post. Target less than 5 cm peak error without changing the existing
wall and frontal probes. Keep all scene colliders in the retry.

## Running comparison

Reviewed 2026-12-17. Use the existing Rust Walk::step and numbered
Stroll.run as the speed and replay reference. The D-370 browser
predictor hardcodes walking even for a run command. Reuse its
60 Hz controller, changing speed per input before diagonal
normalisation. Compare the same 1.4 m of commanded travel over
60 walking or 21 running steps at every base. Keep the 5 cm
peak-error gate and the same clearance tests. A longer step can
miss a change in contact normal, so measure each sample. Reuse the
[Rapier comparison](#sliding-comparison) for the collision response.

The first mixed-speed Passy wire run produced 220.19 mm peak
correction on the bridge return. A reset on a flat road at step 7114
followed by a downward Rapier sweep consumed almost a whole stride
at the first contact. The existing grounded retry covers zero motion.
Compare a second tangential sweep for partial stalls on running
steps against that baseline. Keep collision queries active, require
ground and better forward progress, and preserve the ordinary walking
path. Target less than 10 cm peak wire correction.

The accepted retry uses a [Rapier shape cast](https://rapier.rs/docs/user_guides/javascript/scene_queries/)
after a grounded step loses more than 5 percent of requested forward
progress. D-373 includes walking strides in visits with shop walls.
Other visits keep the step length threshold of 5 cm. The eligible
surfaces are the road and flat island paving. Require the existing ground witness
checks and nearly horizontal surface hits under both endpoints within
0.1 mm of the same height. Allow at most the controller offset plus
1 mm of lift, and reject a hit anywhere on the horizontal sweep.
The [mixed-speed result](../oracles/grenelle-route-geometry.md#passy-running-visit)
includes the unchanged server trace. The finite door is checked after
scene movement as before.

## Kerb height comparison

Reviewed 2026-12-17 against the [Rapier capsule trial](grenelle-passy-access.md#kerb-comparison).
The D-371 server interpolates cell centres and misses the first
hemisphere contact with a raised strip. The peak vertical difference
in the browser trial was 158 mm. For an optional flat lip use the
same geometry as the browser downcast. At horizontal distance d
from the strip, the centre of a sphere of radius r touching its
edge lies sqrt(r² − d²) above the top. Raise the existing ground
only if necessary and only on supported cells within the step band.
Keep the browser cast as an independent reference. Target less than
3 cm peak vertical error on the same crossings, preserving the
lowered route and the original height stream.

## Through the central arch

In the [portal trial](../oracles/grenelle-route-geometry.md#island-arch)
the existing Rapier level retry skipped a 1.88 mm initial penetration
on a triangle seam. The predicted capsule rose 27.5 mm on a flat
road and lost about half a running stride. Compare the original
9 mm lift rejection with a capped 9 mm lift from the same
two certified road heights. Accept at most one skin of penetration
and require the same unobstructed shape cast. Keep the 5 cm drift
limit in the transverse and longitudinal free passages.
