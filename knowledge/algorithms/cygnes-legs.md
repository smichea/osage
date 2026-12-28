---
type: Algorithm
title: Cygnes stair leg placement
description: Fit local and district walkers to the drawn steps while preserving root travel.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/cygnes-legs.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, animation, geometry]
sources:
  - id: native
    resource: https://github.com/smichea/osage/blob/main/crates/osage-humans/src/stance.rs
    title: Osage two-link stance solver
  - id: palette
    title: Three.js r187 skeleton matrix palette
    resource: https://github.com/mrdoob/three.js/blob/r187/src/objects/Skeleton.js
  - id: vertex
    title: Three.js r187 CPU vertex skinning
    resource: https://github.com/mrdoob/three.js/blob/r187/src/objects/SkinnedMesh.js
generated: { by: "OpenAI/Codex", at: "2026-12-18T02:27:41Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

The capsule follows two planes. A shoe extends forward and sideways
across several elevations on the [drawn flight](cygnes-stairs.md).
The discrepancy at the centre of the capsule cannot bound a toe.

# Idea

Use the native[^native] [two-link stance approach](forefoot-plant.md) in the
local trailing view and on district skeletons. Keep the rendered joints, the camera and the
simulation separate.

# Method

Use [forefoot planting](forefoot-plant.md) on the uncorrected clip.
Anchor each ball joint below 35 mm when walking and 22.5 mm when
jogging. Limit translation to 120 mm and fade the release over
40 mm of lift. To follow the rolling sole, remember each skinned
vertex while it stays within 12 mm of a tread. Centre the minimum
and maximum requested translations along each horizontal axis,
as in [cyclic planning](cyclic-foot-contact.md) over a spatial set
instead of a time interval. Limit this adjustment from the joint
anchor to 22 mm walking or 10 mm jogging. Skip feedback on repeated
samples of the same stance. Forget pins on loss of visibility,
leaving the flight, a gap over 120 ms or a root jump over 350 mm.

On a change of heading or restart, accept the previous displayed
toe as a [pivot](stride-heading.md) if the sole was within 25 mm
of its support allowance. End this pivot after 0.55 radians of turn,
230 mm of horizontal demand or loss of the contact band. Ease the
offset back over 120 ms with a 90 mm sinusoidal lift. Clear the
old sole pins even when the authored foot never leaves its low band.
During ordinary swing request up to 55 mm of extra clearance.

When moving with more than 10 mm of requested lift, express the
last displayed forefoot height relative to the current authored
toe. Limit the new vertical adjustment around that offset by
3.5 m/s walking or 7 m/s jogging over at least one 60 Hz simulation
tick. The lower bound also allows the full downward displacement
of the source toe. Give priority to clearing the tread. Apply this
before reach and heel correction. These are limits on the optional
arc, so they cannot bound the final speed of the rendered foot.

When braking, start with the higher foot. Move it from the previous
displayed toe to the idle position over 240 ms, easing horizontal
progress with a cubic and requesting an 85 mm lift at mid-step.
Repeat for the other foot. If the second foot remains in support,
keep tracking its sole points while the idle blend rotates it.
Limit this adjustment from the displayed toe to 35 mm and its
rate to 0.35 m/s. Fade the accumulated shift with the horizontal
release during the second step. Forget pins as each foot lifts.
Let any remaining flight height decay
over the first 120 ms. If even the lower shoe starts over 35 mm
above its support, ease its horizontal target 65% of the way
toward its hip over those same 120 ms before planting it. Restarting cancels this transfer.

Use the two ends of each lip from the visual cook. Find the tread
under each [skinned shoe](skinned-sole-clearance.md) sample by
binary search on signed distances. During swing, smooth the rise
over the last 65 mm before the lip. At rest and in stance use the full tread
height and let the foot reach down. Test the horizontally shifted
shoe before solving reach and let the body rise at up to 1 m/s on
the flight as it recovers from a drop. For each leg choose the largest
deficit plus 3 mm. Lower the body by the larger reach shortfall,
using the horizontal reach and sum of the link lengths.
While jogging or braking, build up to 12 mm of knee extension
reserve at 0.45 m/s. Use the same rate for a 5 mm reserve during
a [stationary recovery pivot](recovery-pivot.md). If reaching a lifted target would require
the pelvis to drop faster than 0.75 m/s, raise that target by the
excess. A planted leg can still demand a larger drop.

Carry the animated knee direction into the new hip to ankle plane.
The law of cosines gives the distance along that axis. Rotate the
thigh and calf to the resulting directions and counter-rotate the
ankle. At rest and in stance recheck the skinned heel twice because weights on the
calf can move a sample across a riser. At each recheck, interpolate
the height of each shoe edge spanning different treads where it
crosses each intervening lip plane. Include any deficit at the
drawn lip in the requested lift. Restore the mixer output before
the following evaluation, even on leaving the stairs.

On first use of a full-detail template, visit each drawn triangle
once for both feet. For four packed unsigned byte or unsigned
short joint indices without normalization, skip the weight
lookup if no joint belongs to either foot subtree. Keep the
attribute accessor for interleaved or normalized data.
Classify each remaining referenced vertex by the largest
positive skin weight, keeping the first influence on a tie.
Keep the four decoded components in a 32-byte Float64 buffer
per scan. Reuse them immediately for the palette of a selected
static vertex. The next point may overwrite the buffer because
palette entries store numeric values and the scan yields only
between triangles. Record
its foot subtree and local index, or cache a miss. Keep edges only
when all three corners belong to the same foot. Deduplicate them
by sorted vertex indices within each mesh. Share these endpoint
indices, bind positions, weights and palette slots between clones
with the same mesh and bone order. Each clone binds its own mesh
and bone references. Follow the Three.js CPU
point transform[^vertex] with a small matrix palette[^palette].
Store each static vertex in bind space. On every pose evaluation
multiply each referenced bone world matrix by its inverse bind once.
Accumulate the original influences in order, then apply inverse
bind and world transforms separately. Use the standard vertex path
for meshes with morph positions.

For district actors, look up to 6 m beyond either end of the flight,
2 m beyond its sides and 800 mm above or below the nearest tread
height. Offer a single idle callback for the district when a
full-detail animated actor enters this band. Recheck the latest
draw, replicated position, physical state and live slot before
starting. Cancel the outstanding callback on scope abort.

With at least 6 ms available, scan the immutable template in groups
of 256 triangles. Pause after 3 ms or with less than 5 ms remaining.
One cursor per template allows another clone to continue the scan.
When ready, bind at most one actor in the callback. Sample the
current shoe matrices, test clearance and discard the tread hints.
The first actual fit resamples both shoes. No animation clock or
joint transform changes during preparation. Direct entry drains a
partial scan synchronously even in browsers without idle callbacks.

Refresh the samples after every leg solve. Reuse the last clearance
for contact tracking only if the final check needed no further
correction. Try the previous tread first, testing both bounding
planes before narrowing the binary search. Never infer a contact
from the previous frame alone.

For walking, project each supporting ball joint with its planned
horizontal offset onto the lateral axis through the animated pelvis.
Use the steered heading. Ignore feet outside the low band or with
more than 10 mm of requested lift. Take 32% of each signed distance
and clamp each contribution and their sum to ±22 mm. Filter this
world displacement with a 65 ms exponential time constant. At rest
and during jogging the target returns to zero. A surface can opt into
[Passy stop balance](passy-stance.md) for the two braking steps.
The island stairs retain the default response.

Translate the body by that displacement. Apply half a radian per
metre of shift to each of three spine joints about the horizontal
axis perpendicular to the shift, expressed in the parent frame.
The total added roll is at most 0.033 rad. Subtract the displacement
when testing reach and solving both legs so that the foot targets
stay fixed. Restore the body translation and local spine rotations
before undoing stride steering. Clear the filter on a reset.
The [lateral transfer replay](../oracles/grenelle-route-geometry.md#lateral-transfer)
compares the projection of two joints against the same support foot.

For district actors within 35 m, reuse the final vertex clearances
in the [instanced shadow draw](recovery-shadows.md). Select the tread
of the closest point on each shoe within 120 mm. Centre a disc on
that tread's samples within 50 mm of the minimum, weighting linearly
toward the lowest samples. Fade the radius from 135 mm to zero as
the gap opens from 20 to 120 mm. Move the centre inward along the
tread normals to seek up to 65 mm of space from each end. Limit
the radius by the four signed distances to the sides, previous lip
and start of the next bevel. Subtract 4 mm of margin and skip radii
at or below 5 mm. Place the disc 6 mm above the tread. The shared
batch can saturate at 128 instances.

The [recovery pivot](recovery-pivot.md) supplies a flat height per actor and overrides the idle ankle frames before the reach solve.

# Invariants

Keep bone lengths, world shoe orientation, root travel and clip
phase. For a district actor, restore the previous leg fit before
restoring the spine and evaluating the next animation. Use the
heading of the packet quaternion plus the lower body's
[stride steering](stride-heading.md), unwrapping each turn across
the yaw seam. Only fit a full-detail, full-cadence skeleton inside
the flight footprint and within 350 mm of tread height. Clear
contact history when leaving this band or yielding to a physical pose.
The district view shares one set of planes. Each actor creates its
own shoe samples during approach or first entry and retains them until removal.
Use the adjusted joints for [direct sunlight](recovery-sun.md).

# Cost

Two legs, 800 vertex samples across the pair for the selected body,
2,066 cached edges from triangles with all three vertices in the
shoe set, one final clearance pass and up to two extra checks at rest or
during stance. Planted feet also resample their pinned vertices
and refresh the contact set. Idle preparation spends additional CPU and can retain shoe
samples for a passer who turns away. The time checks are cooperative.
A single scan chunk, binding, sampling or collection can overrun
the estimate.

# Failure modes

The runtime skips bevel interiors and mixed-weight boundary faces. Horizontal drift remains possible
as the contact patch rolls or reaches the correction bound. The
clips are level-ground gaits. The bevel and early lift can
leave a visible gap. The rig assumes uniform scale and rigid links.

# Alternatives

Three.js r187 CCDIKSolver iterates over a general joint chain.
The fixed leg allows an analytic solve and explicit restoration of
the authored shoe angle.

# Oracle

See the [local stair trial](../oracles/grenelle-route-geometry.md#local-stair-walker),
[straight support](../oracles/grenelle-route-geometry.md#local-stair-support)
[turns and stops](../oracles/grenelle-route-geometry.md#stair-turns-and-stops)
[edge clearance](../oracles/grenelle-route-geometry.md#stair-edge-clearance)
[pivot support](../oracles/grenelle-route-geometry.md#stair-pivot-support)
[swing height](../oracles/grenelle-route-geometry.md#stair-swing-height)
[district trial](../oracles/grenelle-route-geometry.md#district-stair-support)
[crowd timing](../oracles/grenelle-route-geometry.md#stair-crowd-cost)
[first entry](../oracles/grenelle-route-geometry.md#stair-binding-cost)
[direct entry work](../oracles/grenelle-route-geometry.md#direct-stair-entry-work)
[approach scheduling](../oracles/grenelle-route-geometry.md#stair-approach-scheduling)
[two guests](../oracles/grenelle-route-geometry.md#two-district-guests-on-the-island-stairs)
[concurrent browsers](../oracles/grenelle-route-geometry.md#concurrent-stair-browsers)
and [shoe support and shadows](../oracles/grenelle-route-geometry.md#shoe-support-and-shadows).

# Reuse

The [Passy crossing](passy-stance.md) shares supportRig and the idle solve, with a continuous triangle height query instead of tread edges.

The signed planes assume a single convex flight with nonintersecting
sections. Keep this sampler local to the island staircase.

[^native]: [Osage stance solver](https://github.com/smichea/osage/blob/main/crates/osage-humans/src/stance.rs).
[^palette]: [Three.js Skeleton](https://github.com/mrdoob/three.js/blob/r187/src/objects/Skeleton.js).
[^vertex]: [Three.js SkinnedMesh](https://github.com/mrdoob/three.js/blob/r187/src/objects/SkinnedMesh.js).
