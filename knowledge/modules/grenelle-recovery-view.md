---
type: Module
title: Grenelle browser recovery view
description: Display the regional skeleton and watch one nearby walker rise from a collision-tested camera.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/recovery-view.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, camera, animation, recovery]
generated: { by: "OpenAI/Codex", at: "2026-12-18T02:47:14Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Follow the actual displayed pelvis during a rise. Preserve the walking animation when regional physics releases the actor.

# Concepts

## Prior work and target, 2026-12-16

The [native review](paris-recovery-camera.md) applies to the browser because the optics, sweep radius, units and authoritative poses agree. Use the same alternative arm selection, comparing it with the fixed browser arm. Require the open trajectory to stay unchanged and the wall run to keep 1.5 m of framing distance on every sampled frame. Target agreement with the native eye within 1 mm.

[Three.js Skeleton](https://threejs.org/docs/pages/Skeleton.html) can restore a base pose. A full reset loses the gait already evaluated by the mixer. [Object3D](https://threejs.org/docs/pages/Object3D.html) supports world-to-local conversion. The [native display pose](../algorithms/road-display-pose.md) is the relevant baseline for the exact body landmarks, parent transforms and missing-detail rule. Compare matched browser joints with native local positions to within 1 mm and rotation to within 0.001 rad. The existing browser displays only gait. Aim to reproduce a physical rise while preserving the original gait exactly on exit.

# Architecture

The [pose reader](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/road-pose.js) indexes detail packets by companion and walker. Pair each pelvis with the detailed packet for the same walker and chassis tick. A detail change refreshes its walker without advancing the step clock. Invalid detail falls back to the pelvis. The regional export checks the 15 bind landmarks against human_profile::human.

Apply solved poses after animation. Cancel the parent actor transform at the armature. For each mapped bone, rotate its bind offset around the body centre, convert the result through its displayed parent and compose the bind orientation with the solved rotation delta. Use local bind offsets for unmapped joints in a detailed pose. By default, below the two palms keep the animation's local rotations, including on held detail. This avoids straightening the fingers when the palm becomes physical. See the [bonnet comparison](../oracles/pedestrian-impact.md#preserve-authored-finger-rotations-on-physical-walkers). During recovery or a stationary free pose a single stale interval can retain the complete previous pose as described below. On other coarse frames override only the armature and pelvis. Restore the saved local transforms before the next animation evaluation.

# Interfaces

Use the [impact schema](paris-impact-replica.md) already advertised by the visit. Players press R or click the recovery button to follow one loaded walker within 12 m. The nearest eligible pelvis wins, with entity ID breaking ties. Pin that walker until loss, resumption, cancellation or movement input. The displayed camera also positions sounds and captions.

## Arm reach during a prone rise

Use half the bind wrist span as reach. Smooth the opening from zero
at 706 mm to 75.7 percent at 642 mm or less, calibrated by the
[skin trial](../oracles/pedestrian-impact.md#prone-skin-results).
During detailed RISE_DOWN use the phase of the displayed packet,
including held detail. Ease towards local bind rotations over ticks
7–15, hold through tick 24 and release by tick 32. Reduce the blend
as the difference in distal cap heights or error from 700 mm spacing
grows from 10 to 250 mm. This heuristic can also match an unplanted
pose. It does not infer a floor or change physical contacts.

For both models apply a second visual correction after mapping the
received bones. Aim each wrist 50 mm inboard of the distal hand cap.
Use the direction between caps to orient open hands and rotate the
thumb away from the floor. Estimate clearance in wrist space from
joint spheres for the remaining fingers. The cap bottom supplies
the local plane estimate. Use the [two-link arm construction](../algorithms/grounded-rise.md#hand-placement-on-the-belly)
in the incoming elbow plane, blending towards template lengths.
Hold on ticks 15–19 and ease out by tick 25 on the shorter body or
29 on the full reach body. The additional work scales with the
number of finger joints and runs only during a detailed rise.

For a back rise, check 560 mm hand spacing, similar cap heights
and both hands below the pelvis. This last cue excludes the high
forward reach of the fallback. Fade in during ticks 32–41 and out
during 54–64. Use the displayed packet clock for held poses too.
Lower each visible shoulder by up to 12 mm on the shorter rig
using the plant weight. Keep the same wrist target and link lengths.
As the shoulder moves out of reach, add wrist pitch proportional
to the missing distance. Interpolate from 17 to 18 radians per
metre and from a 0.86 to a 1.30 radian cap as reach decreases.
The fingers can remain
in contact after the palm lifts. The [push trial](../oracles/pedestrian-impact.md#supine-hand-support-results)
measures both models with and without network rounding.

A degenerate elbow plane leaves the arm at its transmitted pose.
The [palm trial](../oracles/pedestrian-impact.md#palm-reach-results)
checks the displayed skin, lengths, motion and restoration. This
visual adjustment has no collision query or support force.

For detailed back and prone rises, fade in the ankle lift over
ticks 36–47 and retain it during cooldown. For the foot capsule
axis u, lift by 16 − 55 max(0, −u.y − 0.78) millimetres. This
accounts for the changing sole offset as the toes turn down.
During a back rise before tick 84, the physical heel rolls down.
A level capsule would tip the visible foot backwards. If the
axis is shallower than the bind slope, rotate the ankle position
and orientation about the capsule centre to restore that slope.
Use the horizontal heading of the received axis and the bind
offset of 223 mm forward and 39 mm down. Add the change in lower
cap depth to the lift, using half the bind length minus the
48 mm radius as the distance to the cap centre. Fade both
adjustments in with the lift. Skip the turn for a nearly vertical
upward axis with no reliable heading. Solve each leg in its bend
plane with the hip fixed and both segment lengths preserved.
The [heel trial](../oracles/pedestrian-impact.md#supine-heel-results)
covers the corrected back transfer. The [sole trial](../oracles/pedestrian-impact.md#supine-sole-results)
checks both current rigs on a flat road. A different shoe or
surface may need a different correction.

# Invariants

A camera consumes display poses. It never writes authoritative motion.

# Knowledge

The 2026-12-16 export contained 215 SDK poses. Of those, 143 had a matching detailed packet. On the male skeleton, the maximum discrepancy across the 66 named transforms was 0.00230 mm in position and 0.00000112 rad in orientation. Every frame recovered the pelvis centre within 1 mm and restored the previous animated pose exactly.

On 75 rise and cooldown samples the largest native-to-browser eye error was below 0.002 mm. On the open road the fixed and selected arms matched exactly. At the synthetic wall the fixed arm fell below 1.5 m on 75 frames and the selected arm on zero, at 223 and 224 casts respectively. The selected eye cleared the wall and floor by at least 0.767 m.

The software browser trial loaded both body variants and their hair from the populated dry deck bundle. At 480 × 270 the rendered silhouettes occupied 73, 119 and 156 vertical pixels for one variant and 71, 117 and 154 for the other at frames 0, 37 and 74. Both returned to the ordinary walking position after the last physical packet.

# Reuse

Use the installed Quaternius assets, the Paris descriptor set built by CI and the populated dry [deck manifest](../oracles/grenelle-road-braking.md#the-complete-drive-on-the-regional-state-stream). The optional third argument launches local Chromium with SwiftShader. With only the descriptor argument the test runs the synthetic controls.

```sh
OSAGE_RECOVERY_VIEW="$OUT/rise.json" cargo test --release -p osage-paris-server --features road-animation --test impact_replica visit_driver_transfers_and_returns -- --ignored
node worlds/ville-paris/visit/route/check-recovery-view.mjs "$OUT/paris.protoset" "$OUT/rise.json" "$MANIFEST"
```

# Limits

The first wall is a camera fixture. The [solid wall visit](../oracles/pedestrian-impact.md#solid-wall-and-patrol-return) instead uses the regional box face. Its 75 selected eyes agreed with native within 0.002 mm. Set OSAGE_RECOVERY_FRAMES to a fresh directory to record every pose of the first variant with the wall, floor and shadow visible. The silhouette counts use a separate pass with the background hidden. Chromium replays decoded samples through the district renderer. The separate SDK tests exercise packet dispatch. The combined live gateway, interactive control and renderer have yet to be timed together. Switching between actors is a cut.

## Short gaps in recovery detail

Review on 2026-12-16. In the first solid-wall recording the detail at
frames 0, 15 and 45 lagged by two solver ticks. The current root-only
fallback brought walking limbs back for those three frames.
[Snapshot interpolation](https://gafferongames.com/post/snapshot_interpolation/)
buffers updates to find a later sample, trading latency for smoother
motion. [Godot physics interpolation](https://docs.godotengine.org/en/stable/tutorials/physics/interpolation/physics_interpolation_introduction.html)
also relies on a pair of states. For an immediate view with no future
sample, compare the current fallback with holding one already validated
whole pose for a single regional interval. Aim to remove all three
walking poses without delaying any complete frame. Keep the current
camera target and audio clock. Never decode old limbs against a new
pelvis. Drop the hold on loss of detail membership, malformed payloads
or a longer gap. Measure the held pose age and displacement on replay.

On the 75-sample solid wall trace, 72 current complete poses and three
held pairs replaced all three walking fallbacks. Each hold was two
solver ticks old (33.3 ms). The largest displayed pelvis offset from
the current root was 35.53 mm. Exact pairs still took effect immediately.
The fresh camera followed the root throughout. The test removes the
companion and advances time separately to check both invalidation paths.
This can introduce a one-frame pause. The [native walker](paris-physical-walker.md#short-detail-gaps-on-the-native-client) now follows the same rule.

## Stationary free pose before recovery

The [replica reader](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/road-pose.js)
also holds the preceding complete pair when both modes are Free
and no pelvis component changes by more than 0.0001. This includes
all four quaternion coefficients. A new companion update discards
the old pair. Repeated reads do not extend its two-tick life.
The browser still publishes the new root and phase. A stationary
pelvis can coexist with moving limbs, so the [entry check](../oracles/pedestrian-impact.md#stationary-entry)
covers visible joint displacement as well as root travel.

## Grounded arms before lift-off

The district actor passes its walk surface height into the physical
skeleton. A detailed Free pose near that height can use the
[weighted wrist and elbow correction](../algorithms/rise-finger-clearance.md#supine-entry-before-the-rise)
before the camera engages. Omit the height for raw pose comparisons.
The adjustment depends on the displayed packet, including a held
pair. A distant or upright body retains the previous mapping.

## Returning to the route

After cooldown a stationary district patrol can use the
[level pivot](../algorithms/recovery-pivot.md). The actor keeps
the server heading while the shoes alternate. The physical overlay
is restored before the first idle fit.
