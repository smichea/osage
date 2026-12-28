---
type: Algorithm
title: Grounded rise from a solved human pose
description: Choose a grounded destination and rebuild an upright pose while keeping joint anchors aligned.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/road_vehicle/impact/recovery.rs
licence: MIT OR Apache-2.0
status: draft
tags: [physics, contact, suspension]
sources:
  - id: q12
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/road_vehicle/impact/recovery.rs
    title: Articulated contact, ragdoll and recovery
generated: { by: "OpenAI/Codex", at: "2026-12-18T07:20:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A fallen actor should rise only after it has landed, with room for a standing capsule and less than 5 cm of root discontinuity [^q12].

# Idea

Wait for quiet ground contact, reserve a nearby position and reconstruct centres from relative joint rotations. Validate the entire sequence before retiring the physical bodies.

# Method

Require 30 consecutive public ticks of passive motion with road support. In all eight substeps every body must stay within 0.05 m/s and 0.25 rad/s. Require an upward loaded road contact and reject contact with the chassis.

When a [matched clip](recovery-entry.md) is available, try its final foot
midpoint and facing first. Apply the same path, standing clearance,
wall sweep and reservation checks as for the procedural alternatives.
Before reservation, check the [moving chassis](recovery-chassis-forecast.md)
over the 120-tick rise and hold the final pose for 30 more ticks.
Continue below if the clip or its landing fails.

Remove the bind orientation of the torso. Its forward axis selects back or belly. Derive heading from the spine projection, using the forward axis for a side landing. Compute the first key's foot midpoint by following each three-part leg from the pelvis. Try its horizontal projection relative to the resting pelvis first if it lies within 0.6 m. Retain the pelvis projection and connected walk-grid centres within 0.6 m as alternatives in increasing distance order. Check door clearance, both possible post footprints and five road heights within 5 mm of the walking level. Exclude the retiring actor when testing a 1.8 m standing capsule.

Hold the horizontal pelvis position through frame 48. Tuck both legs. From the back, complete hip flexion early. From the belly, bend the knees first to unload the toes. Both first keys use 125 degrees of knee flexion. Over the next 36 frames subtract the current horizontal foot midpoint from the desired plant. If the preferred destination was refused, ease the plant to the alternative during this interval. Extend through the final 36 frames. Interpolate local rotation changes with smooth endpoint timing. For each child compute the solved parent anchor and subtract the rotated child offset. Translate the assembly so the lowest capsule touches the ground. The symmetric leg chains keep both foot centres fixed horizontally from frame 48 with the preferred destination, and from frame 84 on a detour. Reject any sequence whose pelvis moves 5 cm or more in one frame.

## Transfer from knees to feet

On the belly, accelerate both shins briefly to clear the toes from
an asymmetric rest. Before cubic easing, multiply normalized first
stage time by 1.6 + 1.4 max(0, 1 − tick/12)² and cap at one. Both
the extra rotation and its first derivative vanish at tick 12,
before the hand plant. See the [release trial](../oracles/pedestrian-impact.md#offset-release-results)
for clearance and the early pressure cost.

Keep the additional hip and ankle adjustment dormant through tick 24.
Ease in a further 29 degrees of hip flexion, 10 degrees at the ankles
towards the −40 degree stop and a 2 degree reduction in pelvis pitch
through tick 48. Use this same endpoint to reserve the foot midpoint.
During ticks 49–84 replace normalized joint time t with
t + (0.78 − t)t(1 − t) before the cubic easing. Its derivative
1.78 − 3.56t + 3t² stays positive. The endpoint speeds still vanish
after easing. The position blend for a detour keeps its own clock.
The [transfer trial](../oracles/pedestrian-impact.md#knee-to-foot-transfer-trial-2026-12-17)
compares both intervals against the earlier tuck.

## Transfer from the back

Before touchdown and heel roll, the seated pelvis, hip, knee and ankle pitches
are −58.5, −90, 125 and 22.5 degrees. Their sum is −1 degree.
The foot capsule points down about 9.92 degrees at rest. Rotate
the ankle locally by another −9 degrees so the two end spheres
can support the body together. Ease that correction in over
ticks 30–48 and out over ticks 66–82 with cubic smoothstep.
Apply the same correction at tick 48 when reserving the foot
midpoint. Releasing it before the deep crouch keeps the ankle
above its −40 degree stop. The [heel trial](../oracles/pedestrian-impact.md#supine-heel-results)
checks the planted ends and the distribution of support.

On the preferred assisted path, extension frees ankle travel
after the crouch. Apply a [second heel roll](../oracles/pedestrian-impact.md#heel-support-during-extension)
of −9.5 degrees at both ankles. Ease it in with cubic smoothstep
over ticks 85–96, hold through tick 107 and ease out through tick
120. Recompute the root from the same foot midpoint and the lower
capsule surface. Detours and the unassisted path keep their
original ankle motion.

For the assisted push to the preferred landing only, spread
[touchdown](../oracles/pedestrian-impact.md#seated-foot-touchdown)
across ticks 46–52. With u = (tick − 46)/6 add 1.26 × 16u²(1 − u)²
degrees to each hip. Subtract 17% of this angle at the knee while
seated through tick 48 to keep the feet near the reserved midpoint.
Subtract 2% when the foot lock takes over. At the ankle cancel
the sum of both additions to retain sole orientation. This changes
five interior poses and leaves the reservation and detours alone.
The hip and knee maxima now occur at different times.

Use the same [arm construction](#hand-placement-on-the-belly) on
ticks 13–79 with a different target and release. Flex the spine 11.25
degrees at the seated key. Aim 280 mm either side of the starting
pelvis and 400 mm behind it on the preferred path, 370 mm behind
on a detour. On the preferred path add 3 degrees of spine flexion
scaled by 16 u² (1 − u)² for u = (tick − 42) / 22 between ticks
42 and 64. Also apply the [timed palm unloading](#timed-palm-unloading)
on the preferred path. Subtract the entire
horizontal root displacement, including any sideways detour. Ease in
from tick 12 to 42, stay fixed through tick 53 and ease out to tick
80. Preserve direction when the hand can no longer reach the goal.
This lets it lift instead of pulling the elbow under the shoulder.

During the back push turn the elbow pole about the reach axis to
reduce shoulder X rotation. Before applying the hand weight, subtract
0.74 rad on the left and add it on the right on the preferred path.
Use 0.65 rad for detours. Apply a cubic smoothstep
fade from full bias at tick 42 to zero at tick 60. The reach axis
passes through shoulder and distal hand cap, so this rotation retains
the cap target, elbow bend and local wrist pose. This is a fixed
correction for the city profile. The [joint replay](../oracles/pedestrian-impact.md#procedural-and-moving-entry-joints)
checks the resulting angles and pressure, including the release.

During ticks 49–84 start with t + (0.83 − 1.04t)t(1 − t) before
cubic easing. Its derivative 1.83 − 3.74t + 3.12t² stays positive.
The [push trial](../oracles/pedestrian-impact.md#supine-hand-support-results)
found two large pressure errors, one just after hand release and
another just before reaching the crouch.

### Release and braking

After tick 53 let u = (tick − 53)/31. The exact horizontal midpoint
used for the first reservation is the fixed plant. Other destinations
require a moving foot midpoint during the transfer. Choose once per
trajectory, before generating frames.

For a fixed plant, add f(u) = (−0.04 + 0.28u − 0.08u²)u²(1 − u)
to the clock. The correction starts with zero speed and ends at zero
value. Its derivative is bounded below by −0.16 since
f′(u) + 0.16 = (1 − u)(0.16 + 0.08u + 1.04u² − 0.4u³).
The base derivative exceeds 0.70, so even after scaling the correction
by 36/31 the clock runs forward. Cubic easing brings the joints to
rest at tick 84. On a detour retain 0.12u³(1 − u), which starts with
zero speed and acceleration and has derivative at least −0.12.

For the fixed plant only, add 640u³(1 − u)⁴ degrees of spine flexion
during this interval. This peaks at u = 3/7 with zero added speed
and acceleration at both ends. The [trunk comparison](../oracles/pedestrian-impact.md#trunk-and-pelvis-results)
checks the planted path and the [detour comparison](../oracles/pedestrian-impact.md#moving-foot-midpoint-results)
explains why moving landings retain the earlier motion.

Move the arms forward sooner. For remaining release time r decreasing
from one to zero over ticks 53–80 on a detour, use r − r²(1 − r)²
before cubic easing. On the fixed assisted path use
r = min(1, (80 − tick)/26.29) and r − 1.10r²(1 − r)² instead. Over the first ten ticks add 0.5x²(1 − x)³ radians of spine
flexion with x = (tick − 53)/10. This reaches 0.01728 radians at
tick 57 and vanishes with zero velocity at tick 63. The [release
trial](../oracles/pedestrian-impact.md#supine-release-results)
compares both peaks and the extra arm motion.

Discard the assisted trajectory if a fully weighted cap misses its
target by more than 0.1 mm, an arm centre moves over 100 mm in one
step from tick 13 through 80 or the root check fails. The alternative
reaches forward, uses 29 degrees of spine flexion and keeps the
earlier clock t + (0.75 − 0.8t)t(1 − t). Both trajectories use the
same standing place and the same extension.

## Weight shift during extension

For normalized extension time t over ticks 84–120, add a pelvis
pitch in degrees of (18 − 12t) × 16t²(1 − t)². Apply the opposite
local pitch to both thighs. The product keeps the leg directions
unchanged and the existing midpoint constraint locates the feet.
The extra pitch and its first derivative vanish at both ends.
The trunk stays forward while the knees extend. Angular limits still
apply to the combined hip pitch. The [support comparison](../oracles/pedestrian-impact.md#support-transfer-review-2026-12-17)
measures how much imbalance remains. The correction is a prescribed
trajectory with no feedback from actual reaction forces.

## Hand placement on the belly

Use the [kart driver's two-link construction](../modules/kart-model.md)
with the upper arm and the elbow-to-hand capsule tip as links. During
the tuck, measure ground height relative to the pelvis from the
unmodified pose. Aim each distal cap centre one hand radius above
that plane, 35 cm to its side and 47 cm forward in heading space.
These distances are specific to this rig. Ease in over 15 ticks,
hold through tick 24 and release by tick 40. The approach and release
arc rises up to 45 mm from a linear blend. Bias the arc towards the hand’s current side of the shoulder, up to 60 mm back or 75 mm forward.

Use the cosine rule to solve the elbow hinge, accounting for the bind
angle. Clamp reach to 26 cm through 6 mm short of full extension.
Blend the wrist towards neutral. Aim the resulting chain at the
requested height and horizontal bearing. Twist it around this direction
to bend the elbow outward and back. Rebuild all six arm centres and
check the floor again before translating the whole pose. The two
additional solves per frame stop after tick 39 and add no frame storage.

Check all arm centre steps including entry from the solver and exit at
tick 40. If any exceeds 10 cm or the root check fails, discard the
corrected candidate and regenerate the whole rise without hand targets.
This can cost a second construction. It does not duplicate reservations.
See the [continuity sweep](../oracles/pedestrian-impact.md#arm-continuity-check-before-integration).

A target outside reach or another limb lowering the floor can break
the plant. A capsule tip does not resolve fingers, a flat palm or
the reaction force. The [prone hand trial](../oracles/pedestrian-impact.md#prone-hand-trial-2026-12-17)
checks both endpoints independently.

# Invariants

Frame zero equals the last solver observation. Every reconstructed joint shares one anchor. The 120-frame rise ends in an upright pose followed by 30 frames of cooldown.

# Cost

For B bodies and F frames, constructing a candidate requires O(BF) work and storage. Candidates are tried sequentially after sorting nearby cells.

# Failure modes

A body still riding a car cannot stand on the road. Unsupported, obstructed or refused destinations retain the physical actor for a later attempt. The two-pose post bound can reject otherwise usable space. Side landings choose by the sign of the torso’s upward component.

# Alternatives

Blending centres independently can open joints. Moving directly to a standing capsule can produce a large root jump.

# Oracle

The [ground transfer trial](../oracles/pedestrian-impact.md#ground-transfer-trial-2026-12-17) tracks floor contact, centre travel and pelvis descent. The [grounded recovery cases](../oracles/pedestrian-impact.md#grounded-recovery) compare all solved poses at handoff, measure pelvis steps, verify support and check both foot centres during extension.

# Reuse

[Paris pedestrian recovery](../modules/paris-road-recovery.md) uses this method after [posture release](road-posture-release.md).

[^q12]: [Articulated contact, ragdoll and recovery](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#q12--articulated-contact-ragdoll-and-recovery).

## Fixed walls during recovery

Review on 2026-12-16 before adding the Q18 wall. The current destination
test uses a [Rapier scene intersection](https://rapier.rs/docs/user_guides/javascript/scene_queries/)
(guide 0.21). This tests one pose. A linear shape cast covers translation
but can miss the arc of a rotating forearm. The applicable reference is
[Parry nonlinear casting](https://docs.rs/parry3d/0.31.1/parry3d/query/fn.cast_shapes_nonlinear.html)
(0.31.1, already used in patrol prediction). Use its constant angular
velocity and linear centre motion for each consecutive pair of poses.
It costs iterative queries and assumes a specified interpolation.

Compare with the current standing test on a clear landing and on one
with an obstruction along the rise. Aim for zero reservations through
the obstruction, unchanged clear poses and no queries on roads without
walls. Compare any spatial rejection against the same casts without
rejection on identical intervals. Count calls and missed contacts.
This tests integration and query cost. It cannot establish a better
collision solver than Parry.

For a capsule swinging from −60° to +60° beside 101 box positions,
the expanded centre segment reduced nonlinear casts from 101 to 41.
All 24 blocked intervals were retained, including the central box
where both endpoint tests were clear. The [regional and head clearance
trials](../oracles/pedestrian-impact.md#solid-wall-and-patrol-return)
exercise placement and reservation. With W registered walls, a candidate
adds at most W × B × F bounds tests and as many nonlinear casts.

## Whole rise bounds for mapped buildings

Review on 2026-12-16 before changing the rejection stage. The reference
above still applies to Rapier 0.36.1 and Parry 0.31.1. With 34 Grenelle
buildings it can visit 61,200 intervals for one clear landing. Compare
against the existing per-interval filter and reuse Parry's inclusive
[AABB intersection](https://docs.rs/parry3d/0.31.1/parry3d/bounding_volume/struct.Aabb.html).
A single envelope over all capsule endpoint spheres is cheaper to build
than a hierarchy over the changing poses. It may discard fewer objects
in a dense interior. Keep the existing filter for overlapping buildings
and skip envelope construction below two walls. Require identical clear
poses, zero reservations through the head obstruction, and zero interval
visits for 34 remote meshes. Count work separately from elapsed time.

The differential test moves the 15 landmarks through a half turn and a
vertical translation over 120 intervals. Of 35 parallel planes spaced
4 m apart, one overlaps the envelope. The filter retained every interval
candidate and reduced interval checks from 63,000 to 1,800. Construction
visits 1,815 part poses and adds 35 whole-envelope comparisons. Touching
bounds remain eligible. The [mesh trial](../oracles/pedestrian-impact.md#solid-wall-and-patrol-return)
checks the full reservation path separately. Neither test measures CPU time.

## Paired timing plan, 2026-12-16

Compare D-289 to the same Parry interval queries with the outer filter
disabled on the same solved rise and immutable scene. Include envelope
construction. Follow the [crowd timing trial](https://github.com/smichea/osage/blob/main/worlds/paris/native/examples/pedestrian_crowd.rs)
with the Linux thread CPU clock to exclude other test threads. Alternate
batch order, warm each path and report median and p95 batch means.
Require the same decision for retained Grenelle meshes, nearby openings
and an early obstruction. Expect less work on the bridge and allow for
a regression when the first obstacle blocks the candidate.

## Triangle bounds inside an opening

Review on 2026-12-16 before adding a mesh filter. D-289 still submits
all intervals for a mesh surrounding a gap. Reuse the existing triangle
hierarchy via Parry 0.31.1 [Bvh::intersect_aabb](https://docs.rs/parry3d/0.31.1/parry3d/partitioning/struct.Bvh.html#method.intersect_aabb).
Its inclusive leaf comparisons retain touching faces. Stop at the first
overlapping triangle box. Enumerating all triangle boxes would also
preserve the gap but would scale linearly with mesh detail. Limit this
shortcut to identity poses where the two frames agree. Compare against
D-289 and the original interval queries on the same poses. Seek a lower
median for the two nearby openings with unchanged decisions. Report
overhead on the obstructed case as well.


D-290 applies the envelope even to one mesh. For a single box there
is no envelope pass. The [CPU trial](../oracles/pedestrian-impact.md#recovery-wall-cpu-trial)
compares all three paths. A triangle bounding box may span empty space
and force the full interval loop. The early test alone never declares
a collision.

## Timed palm unloading

For the supported back rise, vary angular acceleration independently
of the shoulder position. Subtract 2.5° of spine flexion with a
smoothstep ramp over ticks 28–44, hold through tick 56 and fade out
over 56–82. This keeps both displayed arms within reach. Superpose
a forward pitch correction to [reduce the load needed on the hands](../oracles/pedestrian-impact.md#unloading-the-palms-on-the-back-rise).

Use 0.85° per tick of speed change. Add 45/53 of it at tick 47,
subtract one third at each tick from 50 through 52, then add
2/53 at each tick from 72 through 75. Evaluate the displacement
directly by multiplying each speed change by the elapsed tick count
clamped below at zero. The net speed change is zero and the positive
and negative impulses have the same mean tick, 51. Thus both the
angle and the speed correction disappear by tick 75. The bias
continues until tick 82. The correction precedes arm reconstruction.
It uses no feedback or per-actor history.

The constants were selected on a single level-road back rise.
Detours, the hands-free fallback, the prone rise and the external
motion clips keep their existing clocks.

## Balance through the crouch

On the same preferred assisted path, apply a local spine pitch
after the timed unloading and before arm reconstruction. Use a
uniform cubic B-spline with 13 controls in degrees, centred at
ticks 62 through 110 every four ticks. For distance u from the
control centre in four-tick units, use (4 − 6u² + 3u³)/6 below
one and max(0, 2 − u)³/6 otherwise. The correction starts at zero
at tick 54 and disappears at tick 118. It can carry angular
velocity through the crouch even when the leg clock stops.

At release also subtract 2z(1 − z³)³ + z²(1 − z)² degrees over
ticks 55–64, with z = (tick − 55)/9. This changes acceleration
just after the last supported hand pose. It is zero at both ends
with zero final speed. The last five spline controls account for the second heel roll.
Over ticks 100–120 also subtract 9t²(1 − t)² degrees with
t = (tick − 100)/20. This pitch change peaks at 0.5625 degrees
and ends with zero angular velocity.

The [balance trial](../oracles/pedestrian-impact.md#balance-through-the-crouch)
fits the controls offline. Each affected frame tests 13 distances
and accumulates at most four terms. There is no runtime optimizer.
The same curve is used for different initial poses. It cannot
guarantee support or a lower peak force on the feet.

## Release under load

For the fixed assisted path add five short pitch changes during
ticks 54–64. Multiply elapsed time e in ticks after each start by
(1 − (e/(65 − start))²)³. Use zero before the start and from tick
65 on. Apply these rates in degrees per tick to the resulting
ramps, adding the opposite knee pitch to the ankle so that the
sole retains its direction.

| Start | Spine | Knee |
| --- | ---: | ---: |
| 53 | −0.03 | −0.18 |
| 54 | 0.69 | −0.20 |
| 55 | −1.14 | 0.70 |
| 57 | 0.17 | −0.03 |
| 60 | 0.04 | −0.16 |

Evaluate once per affected pose before composing joint rotations.
The [release replay](../oracles/pedestrian-impact.md#release-under-load)
measures the cost in hand share and the remaining separation
between palm and road. These changes do not enforce a force limit.
