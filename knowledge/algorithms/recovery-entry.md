---
type: Algorithm
title: Match a settled body to a recovery phase
description: Find the yaw and time that align labelled capsule endpoints with a one-shot motion.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/road_vehicle/impact/animation/matching.rs
licence: MIT OR Apache-2.0
status: draft
tags: [physics, animation]
sources:
  - id: transition
    title: Inertialization transition cost
    resource: https://theorangeduck.com/page/inertialization-transition-cost
  - id: motion
    title: Motion Matching
    resource: https://github.com/orangeduck/Motion-Matching
  - id: mirror
    title: Motion Matching database generation
    resource: https://github.com/orangeduck/Motion-Matching/blob/main/resources/generate_database.py
  - id: skate
    title: Footskate cleanup for motion capture editing
    resource: https://graphics.cs.wisc.edu/Papers/2002/KSG02/
  - id: clip
    title: Free Game Animations
    resource: https://github.com/Kinemiq/free-game-animations
generated: { by: "OpenAI/Codex", at: "2026-12-18T03:12:47Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A fallen pedestrian can lie at any heading. Playing a fixed frame
from an authored rise can abruptly move the arms and legs.

# Idea

Compare corresponding body points as in transition scoring[^transition].
Specialise motion matching[^motion] to a body at rest with no requested
travel. Search time, yaw and limb assignment. Keep gravity fixed.

# Method

Project a one-shot clip onto the physical profile at 60 Hz. Retain
poses whose chest faces up or down within 60 degrees, leaving at least
half a second. Require an upright torso at the last key. For each of
the 15 capsules subtract the pelvis centre from both endpoints.
For candidate points p and settled points q, the optimal yaw is
atan2(sum(p.z q.x - p.x q.z), sum(p.x q.x + p.z q.z)).
Choose the least RMS distance after rotation on the same side.
Reject errors above a provisional 0.28 m. Test the opposite limb
assignment too[^mirror]. Reflect query endpoints in X and swap left
and right limb chains. Negate the fitted yaw for the reflected match.
For playback, rotate the original sample by the opposite heading,
swap its limbs and negate centre X and quaternion Y and Z. This
implements the reflected rotation on the symmetric city profile.
Keep the closest phase for each track and assignment. Rank these
entries by RMS, breaking ties by installation order and then favouring
the original over reflection. Build one path at a time. If a candidate
fails the trajectory, landing, wall or occupancy checks, try the next
entry under the cutoff. The first accepted reservation ends the search.
When the initial error exceeds the cutoff, try the moving entry below
before reserving the preferred procedural destination.

Preserve frame zero and sample the remaining motion over 120 steps.
Blend parent-relative rotations with a cubic smoothstep through step 24.
Rotate the source pelvis displacement into the matched heading. Rebuild
the body from shared anchors. Choose the lowest non-arm capsule as
support and adjust each arm about the shoulder. Sum the horizontal
lever arms weighted by penetration, rotate about the perpendicular
axis by the elevation change of the lowest endpoint, and recompute
up to five times. Reject residual lift over 5 mm. Check for planted feet before computing the final landing.
A foot participates when its capsule stays within 5 mm of the floor
at consecutive ticks. Average the participating feet’s horizontal
corrections relative to their previous centres. Limit the change
to 10 mm per tick. Carry the accumulated translation forward even
after release. This minimises the sum of squared centre movements
under a shared translation bound. Unlike a full footplant solve[^skate],
the shared horizontal translation leaves relative rotations intact
and cannot eliminate opposing slips during double support. Before
scene tests, [limit vertical acceleration and reduce horizontal
moment error](rise-transfer.md) during foot transfer with leg
adjustments on the matched suffix. Check the corrected foot midpoint,
heading and full path in the [scene](../modules/paris-road-recovery.md).

## Moving entry

If the best direct match has the right orientation but exceeds the
distance cutoff, build the preferred [grounded rise](grounded-rise.md).
Query its tuck at ticks 12, 24, 36 and 48. Sort the surviving entries
across all four times by the same RMS error. Equal errors retain the
earlier tick. Keep every frame through the selected tick k intact.
Map the remainder of the source clip to 120 − k ticks. For normalised
time t use source fraction t(1+t)/2. This starts at half the linear
rate and ends at 1.5 times that rate. Over the first 42 ticks after
k, interpolate from the continuing procedural joint rotations and
pelvis translation to the aligned clip with cubic smoothstep. Allow
up to 15 mm common horizontal correction per tick during the moving
entry and subsequent playback. The direct entry retains its original
24 ticks, linear source clock and 10 mm correction cap.
Recompute support, check the
landing against the original pelvis and sweep the entire path including
the prefix. Reserve only after those checks pass. On refusal try the
remaining candidates, then the original procedural destinations.

# Invariants

A common translation and quaternion sign changes preserve the score.
Equal scores within one assignment keep the earliest phase. Sampling beyond the last key
holds the standing pose.

# Cost

Cache 30 points per retained phase. Each query visits every cached
phase twice. For N tracks, sort at most 2N candidates in O(N log N)
time using O(N) space. A proposed path additionally
projects 121 skeletal poses and stores 121 frames of 15 transforms.
The transfer pass stores mass heights and retains original frames
at edited ticks for up to six sweeps. A failed reservation can repeat
this work on a later tick.
The moving entry adds four queries and up to eight proposed paths
per track after constructing the preferred procedural motion.

# Failure modes

A feasible second phase in the same assignment may be missed.
The threshold needs calibration across drops. Endpoint distances
cannot detect pure axial twist. The test clip[^clip] covers one side.
The score alone says nothing about space, support or foot sliding.
Moving entries compare position without velocity. An early clip phase
at a late tuck tick can accelerate playback. The client test compares
finite differences across received samples and cannot detect excursions
between packets.

# Alternatives

[Grounded rise](grounded-rise.md) uses hand-built keys for both sides.
Velocity features may help when starting before rest.

# Oracle

Run the ignored road_impact test get_up_preserves_the_standing_endpoint
with road-animation and the manifest assets installed. See the [server trial](../oracles/pedestrian-impact.md#matched-recovery-results). Check a transformed
known phase, the terminal pose and four simulated drops. The
second_rise_can_land_when_the_first_is_reserved trial changes the
root translation of a second clip in memory. It checks refusal,
stable tie ordering and preservation of the library after a failed
replacement.

# Reuse

Compare entries across clips on the same physical profile. Check the
entire blended path and reserve the landing before transferring control.

[^transition]: [Daniel Holden, Inertialization transition cost](https://theorangeduck.com/page/inertialization-transition-cost).
[^motion]: [Motion Matching](https://github.com/orangeduck/Motion-Matching).
[^mirror]: [Motion Matching database generation](https://github.com/orangeduck/Motion-Matching/blob/main/resources/generate_database.py).
[^skate]: [Kovar, Schreiner and Gleicher, Footskate cleanup](https://graphics.cs.wisc.edu/Papers/2002/KSG02/).
[^clip]: [KinemIQ CC0 collection](https://github.com/Kinemiq/free-game-animations).

## Grounding comparison

The first flat-floor replay matched the clip but let an elbow raise
both feet by 20 cm. Compare [analytic limb IK](https://theorangeduck.com/page/simple-two-joint)
and [iterative chain IK](https://threejs.org/docs/pages/CCDIKSolver.html).
A wrist target alone leaves the forearm free to penetrate. Test rotating
the arm about its shoulder to clear the lowest capsule endpoint while
preserving the elbow and wrist rotations. Require a non-arm support
within 5 mm of the road, no new penetration and no segment jump of
10 cm or more. This is a geometric test, not a balance measurement.
