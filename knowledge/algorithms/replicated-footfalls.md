---
type: Algorithm
title: Replicated ground material at heel contact
description: Resolve a walking player's support and step number once on the Paris region.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/road_vehicle/impact/animation/replica/footfalls.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, footsteps, replication, sound]
sources:
  - id: ray
    title: Rapier scene queries
    resource: https://rapier.rs/docs/user_guides/javascript/scene_queries/
  - id: local
    title: Grenelle local footstep material trial
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/footstep-materials.md
generated: { by: "OpenAI/Codex", at: "2026-12-16T19:56:35Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Remote clients infer strides independently from delivered transforms.
They always play paving, even on asphalt. Packet thinning changes the
heel number, location and noise seed.

# Idea

Review on 2026-12-16. Use the existing local support trial[^local] as
the material baseline and Rapier closest ray queries[^ray] as the
geometry method. A walk grid height alone cannot distinguish finishes.
The region sees all authoritative positions and can bind a contact to
its support before replication. Keep local prediction independent.

## Browser motion baseline

Review on 2026-12-16. Reuse the comparison with Johansen's sampled
gait and Kovar et al.'s stance constraint in [cyclic foot contact](cyclic-foot-contact.md).
The [native forefoot plant](forefoot-plant.md) addresses sliding after
sampling. First measure timing independently on the browser rig.
The district mixer starts each clip at an appearance-dependent phase.
At 0.979 m/s the 40/30 s walk loop covers 1.305 m per pair of steps.
The regional threshold implies 1.5 m. For the same poses measure when
the actual skinned shoe enters a low band relative to its minimum and
compare with heel publication. Check both models, both feet, the
number of landings, absolute p95 timing error and horizontal travel
of the supporting vertex. Aim for one visible landing per event within
50 ms without increasing contact slide. Preserve the authoritative root
and leave autonomous passers and non-participating visits unchanged.

## Running baseline

Review on 2026-12-16. Revisit [Johansen's footbase analysis](https://runevision.com/thesis/)
and [Kovar et al.](https://graphics.cs.wisc.edu/Papers/2002/KSG02/)
for the stance and swing distinction. Sample the installed Jog_Fwd_Loop
and Sprint_Loop on both bodies. In the 28/30 s jog loop the forefoot
travels about 1 m during the low interval at the D-222 nominal rate
of 5.919 m/s. Sprint has a faster low foot and a larger floor penetration
on the same bodies. The old 0.75 m interval cannot fit even the low
portion of the jog. Uniform playback at the nominal rate instead gives
2.762 m per step and few contacts at 4 m/s. Compare that existing
district playback with a trial at 1.59 m per step (about 12 ticks at
4 m/s). Keep the nominal playback rate in stance, then advance the
remaining phase smoothly in flight. Measure the cost in peak swing
speed, shoe displacement during support, event count and skew on the
same straight path. Require alternating contacts within 50 ms. This
is a timing experiment on existing animation, not an external benchmark.

## Pace changes

Review on 2026-12-16. Compare the current hard switch at the same
fraction of a step to [Three.js action weights](https://threejs.org/docs/pages/AnimationAction.html)
and the normalised gait analysis in [Johansen](https://runevision.com/thesis/).
A time-based crossfade alone leaves two independent clocks. Reuse the
two measured contact phases and evaluate both at the same progress
during a change. Compare instantaneous switching and a short blend on
identical region packets for both bodies. Require one alternating landing
per event, at most 50 ms audio offset and no movement of the root.
Measure peak three-dimensional speed of either forefoot around each
switch, displacement of a supporting vertex and cost in simultaneous
actions. Reject a lower speed bought with lost footfalls.

## Rendering between updates

Review on 2026-12-16. [Fiedler’s snapshot interpolation](https://gafferongames.com/post/snapshot_interpolation/)
buffers positions to absorb jitter. The [native Paris buffer](../modules/paris-native.md)
starts 100 ms behind and bounds travel to 100 ms at the last velocity
and 0.5 m. D-537 spreads that travel over 200 ms after sparse samples.
Delaying only the browser root by 100 ms would put a newly received
heel behind its audio. Compare the shipped hold to a short horizontal
projection from two accepted poses. Limit it to one 30 Hz interval
and 4/30 m. Advance both active clip phases by the drawn distance
without writing to the SDK pose or generating a sound. Preserve the
exact received position on arrival. Measure held frames, speed peaks,
deviation from the reconstructed line, shoe displacement, and all
contact timings at 30, 60 and 120 Hz. Exercise silence, abrupt stops
and corrections separately. Unannounced turns can cause overshoot.

## Stable running gaps

Review on 2026-12-16. The lateral replay reaches 36.30 m/s on draws
36 and 87 at 120 Hz, on arrival after the single-tick lead expired.
The buffered interpolation and open native implementation reviewed
above trade presentation delay for smoothness. The native 100 ms
extrapolation can cover these two-tick intervals, but would permit
40 cm of overshoot at 4 m/s. Keep the synchronous browser heel and
use D-277 as the matched control. Test a two-tick horizon only when
two successive running velocities agree and the projected path
stays within this step. Measure peak airborne shoe speed, held
intervals, p95 position error, landing displacement and audio skew
on identical mixed transforms. Reject changes losing a contact or
exceeding 60 mm of displacement. Exercise turns and quantify the
extra error on an unannounced stop separately.

# Method

As of D-273 a walking stride advances by horizontal travel divided by
0.979 × 20/30 m. Above 2.5 m/s D-274 uses 1.59 m per step.
Keep fractional progress across pace changes. On a crossing cast a short vertical
ray at the feet into the verified static contact mesh. Publish position,
regional tick, step sequence, speed and material together for three
30 Hz ticks. Identify the event by walker and tick. Use the sequence for
gait variation even when another event was lost.

For browser players in these regions advance the walk clip by horizontal
root travel divided by 0.979 × 40/30 m. Set its starting phase to 0.946,
just before the left shoe reaches the low band. Odd events restore the
opposite half cycle. When an event trails a transform, include horizontal
travel since its captured point for at most two ticks and under 0.5 m.
Wait for the matching baseline if it arrives first. Ignore repeated draws
without new travel. The sound toggle has no effect on clip phase.

For Jog_Fwd_Loop use half-cycle parity and progress within the step.
For distance d in [0, 1.59) m let N = 5.919 × 28/30 m. Start at
phase 0.027 for the left foot or 0.527 for the right. Advance d/N,
then add (0.5 − 1.59/N) times smoothstep from 1 to 1.59 m.
Wrap at one cycle. The smoothstep contributes zero rate at either end.
The offset was calibrated on the same installed bodies used in the
[running replay](../oracles/pedestrian-impact.md#running-contacts).
Crossing 2.5 m/s during locomotion starts a 200 ms linear blend.
Both actions sample their respective phases at the same progress.
A reversal starts the incoming action at its previous contribution,
keeping the sum of weights at one. Stop the outgoing action once its
weight reaches zero. Idle clears any unfinished transition.
See the [mixed replay](../oracles/pedestrian-impact.md#changes-of-pace).

Between receipts the browser uses the last horizontal velocity from
one or two ticks of accepted motion, above 0.2 and up to 4.001 m/s.
By default clamp draw age to one tick and travel to 4/30 m. The projected step
progress drives both clips without updating the accumulated phase.
Hold the sample when a full tick would cross a half cycle, or on the
first walking support sample. This protects the touchdown pose on a
change of pace. The [comparison](../oracles/pedestrian-impact.md#between-player-updates)
includes the unrestricted pilot. During a silent outage a bounded
visual offset can remain until a fresh pose arrives.

For a run with consecutive accepted velocity vectors less than 0.01 m/s
apart and at most 100 ms between receipts, use a 50 ms horizon capped
at 20 cm. Instead of holding the whole last interval, limit the extra
progress to the remaining distance before phase 0.48 or 0.98. This
leaves 6.36 cm of the running step for the next authoritative heel.
An already closer sample holds. The [matched trial](../oracles/pedestrian-impact.md#steady-running-gaps)
also measures the larger maximum lead on an unexpected stop.

# Invariants

Only controlled walkers generate these events. A discontinuity resets
the distance baseline. A repeated state cannot replay a strike.
Older regions still use client stride inference.

# Cost

One indexed ray per heel. Volatile data accompanies the existing walker.
The original seven payloads in the [two-client trial](../oracles/pedestrian-impact.md#regional-footfalls) took 23 to 25 bytes each before framing and repetition. The region also retains a static triangle index shared by walkers.

# Failure modes

A receiver missing the whole window loses the contact. Untagged ground
uses the original local asphalt fallback. The ray omits dynamic props.

# Alternatives

A separate material update can cross an older motion packet in flight.
Replicating all support triangles duplicates content already in the visit.

# Oracle

Require correct material on both surfaces, the same step identity for two
receivers and no duplicate sound under repeated delivery. Compare with
the old all-paving result on the same path. Use the [shoe replay](../oracles/pedestrian-impact.md#skinned-player-landings) to check timing and motion independently of the caption.

# Reuse

[Grounded footsteps](moving-footsteps.md)

[^ray]: https://rapier.rs/docs/user_guides/javascript/scene_queries/

[^local]: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/footstep-materials.md
