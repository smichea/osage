---
type: Attested Computation
title: Quadruped side contacts on a suspended chassis
description: Measure full hull overlap, hinge error and audible contact episodes for a passive four-legged machine.
status: draft
tags: [oracle, physics, replay]
runtime: shell
parameters: []
executor:
  resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/road_vehicle/impact.rs
  receipt: [exit_status, output]
attester:
  resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/tests/road_impact/quadruped.rs
generated: { by: "OpenAI/Codex", at: "2026-12-17T08:37:32Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Computation

Run the focused checks and the full Q12 side grid on the same
binary. Run the isolated momentum check separately.

```sh
cargo test --release -p osage-world-paris --features road-animation --test road_impact quadruped -- --include-ignored --nocapture
cargo test --workspace --exclude osage-client --test contacts dynamic_contact_transfers_momentum_to_the_second_body
```

The [road impact scene](../modules/paris-road-impact.md) uses the
standard suspension on level asphalt. A 36 kg passive machine has
one horizontal trunk and four legs with two hinges each. Use seed
parity for the sign of the starting X coordinate at 1.35 m from
the centreline. The next base-five digit selects an approach speed
between 2.4 and 4.0 m/s in 0.4 m/s increments. The tens digit
selects a longitudinal offset from −0.72 to 0.72 m in 0.16 m steps.
Start 0.10 m above the road. Use 30 public suspension warm-up ticks.

# Measurements

Require a first positive normal impulse on the intended flank.
Its local anchor must reach 0.87 m from the centreline and the
outward normal must project above 0.95 onto the lateral direction.
The [bonnet projection](pedestrian-impact.md) omits this region.
Check a reference octagonal prism against all nine posed capsules
on every 480 Hz substep from two steps after first load. The broad
phase excludes a capsule only if its bounding sphere misses the hull
bounds. A fresh Parry contact query uses the solved transforms.
This is separate from cached solver witnesses but shares the same
geometry library. Test a known 10 mm penetration, an air gap,
a clipped corner and a bevel on both sides.

Count [sound episodes](../algorithms/road-impact-onset.md) using the
raw active contact sequence. Eight consecutive clear substeps
rearm the next load. Check the exact onset tick and substep and
recompute the half impulse times closing speed proxy from all
loaded points on the onset substep. Keep unloaded support in the
episode. Report the sum of onset estimates in joules. This excludes
later impulses and cannot measure total contact work.

Require finite centres and velocities and unit orientations.
Report how many seeds exceeded the original four-second observation
window. Observe up to 12 seconds to reach 30 consecutive ticks with every
part at or below 0.05 m/s and 0.25 rad/s throughout each tick.
At every substep of this window require both capsule endpoint centres
to stay within 5 mm of their positions at the start of the window.
Restart the window on excessive displacement or speed. This additional
test distinguishes slow drift from rest. It does not bound surface
motion due to axial spin beyond the angular velocity limit.
Measure the final off-axis swing and excess hinge twist.
Fail for peak overlap over 20 mm or hinge error over 5 degrees.
The separate zero-gravity pair checks momentum drift below 1%.
After cooldown, check the [departure stride](#departure-after-cooldown).

# Used by

[City Q12](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#q12--articulated-contact-ragdoll-and-recovery)
uses this trial alongside the human drops and the recovery tests.

## Comparison protocol

Start with D-342's [road rig](../modules/paris-road-impact.md) without
additional mechanical resistance. The original smoke test failed to
observe 30 quiet ticks on five of six approaches by four seconds.
Traces showed a quiet trunk with moving lower legs. Run the same
inputs with the longer observation window, preserving the four-second
count. Include both speed bounds and the cap travel bound.

Setting the coefficient to zero removes the extra hinge motors and
leaves the structural joints intact. To reproduce the control, use
`scene.set_hinge_damping(0.)` in `trial` and retain the failing seeds.
The control recorded 112 onsets, 15,277.606 J of summed onset proxy,
0.6083 mm peak overlap and 0.01410 degrees peak final hinge error across
the 100 cases. Only two met the rest window by four seconds, 97 settled
later, and seed 10 had just 18 consecutive quiet ticks at the deadline.
Its reported angle is the terminal value, not evidence of rest.

The D-343 prototype shared the structural motors with the
[hanging branch controller](../algorithms/hanging-ragdoll-branches.md).
All 100 settled, with 11 beyond four seconds. The last window ended
at tick 463. The prototype cannot preserve independent control of
the two damping settings. D-344 separates their solver constraints.
For seed 10, setting and then clearing resistance before the first
step reproduced the original chassis and part states at all 420
public ticks. Leaving resistance enabled changed the trajectory.

## Results on the same 100 approaches

| Measurement | Free hinges (D-342) | Separate motors (D-344) |
| --- | ---: | ---: |
| Quiet by 4 s | 2 | 88 |
| Quiet by 12 s | 99 | 100 |
| Last successful window end (tick) | 482 | 466 |
| Contact episodes and matching cues | 112 | 100 |
| Summed onset proxy (J) | 15,277.606 | 15,229.836 |
| Peak overlap (mm) | 0.6083 | 0.6686 |
| Peak terminal hinge error (degrees) | 0.01410 | 0.00863 |
| Maximum endpoint drift in final windows (mm) | 4.9269 | 4.9804 |

The separate motors add eight solver constraints. They increased
peak overlap by 0.0603 mm and brought the last machine to rest by
7.77 s. The largest drift is close to the 5 mm acceptance limit.
These results apply to the specified mass distribution and timestep.

## Righting on a level road

The [folded rise](../algorithms/quadruped-rise.md) starts at
the end of the quiet window. Compare the same 100 seeds on
the debug road-animation build. The first two candidates shorten
the pivot if the full path intersects the chassis. The final
one shifts the trunk during preparation instead.

| Candidate | Under 5 mm of planted drift | Peak drift | Peak trunk step |
| --- | ---: | ---: | ---: |
| D-444 extended legs | 15 | 168.388 mm | 18.047 mm |
| D-445 folded legs | 91 | 136.038 mm | 18.741 mm |
| D-445 folded with preparation shift | 100 | 0.025 mm | 18.741 mm |

Seeds 35, 45, 60, 77, 86, 87, 91, 94 and 95 needed 20 mm of
horizontal preparation travel. The drift column measures horizontal
distance from the first low distal cap centre at or after the
end of preparation, while within 5 mm of the road. It excludes
the initial fold and does not track the surface patch.

Check all nine poses against the solved start and each sampled
chassis during 120 rise ticks and 30 cooldown ticks. Require
finite poses, unit rotations, hinge errors below 5°, trunk steps
below 50 mm and a lowest point within 5 mm of the road.
All four distal caps must stay within that tolerance from tick
120. All cases passed without detected overlap during recovery.
Seed zero also checks refusal before rest and a second attempt
after a failed reservation with unchanged car and actor states.
The dynamic contact measurements through rest reproduced D-344.
This test cannot validate the lateral torque needed for a real roll.

## Departure after cooldown

Run the quadruped checks above and the static control below.

```sh
cargo test -p osage-world-paris --features road-animation --lib transfer_keeps_mass -- --nocapture
```

D-446 and D-447 compare [a four-foot crawl](../algorithms/quadruped-stride.md)
with constant horizontal trunk speed on the same foot schedule.
At 60 Hz the final 208 intervals cost 3.47 s for 140 mm.
The initial 132-interval trial failed to account for the tilted
shin cap bottom at the join and produced a pressure miss in an
isolated timing sweep. Correct the standing height using the cap.
Use 16 ticks of transfer and 32 ticks of swing with quintic advance.

In each direction the constant-speed control stayed inside the
support triangle on all 124 three-foot samples, with 2.565 mm
minimum static margin. Pausing the trunk during swing increased
this to 10.938 mm. In a separate heading-zero comparison the
[rigid pressure point](../algorithms/rise-hand-load.md) missed by
4.22 mm at constant speed and stayed 5.01 mm inside with transfers.
Count only distal caps within 0.01 mm of the stance plane for
pressure and include the stationary frames at each end.

In D-447 all 100 debug replays completed a stride after the 30-tick
cooldown. Try forward first. Seeds 10, 35, 40, 77, 86, 87 and
91 used reverse. The smallest inferred pressure margin was
5.010 mm. Require more than 4.5 mm. The largest trunk step was
6.006 mm. Horizontal drift while a cap was within the wider 5 mm
visual tolerance reached 0.998 mm. Check one lift per leg,
at least 39 mm of clearance, at least three low feet, hinge
errors below 5 degrees and zero sampled hull overlap.
Compare each centre across the join within 0.01 mm.

Check a forward wall with a clear reverse path, a path beyond
the road edge, a wrong level, a start in the chassis, a refused
reservation and a forward then backward pair. The direction
preference belongs to this test. Dynamic obstacles still need
host protection and the pressure result omits friction limits.

## Rolling continuation

D-448 requests up to three consecutive cycles on the same
100 approaches. Keep the vehicle moving on the public clock.
The accepted stream must last 192 ticks per cycle plus 16 for
the exit. Count one lift per leg per cycle. Apply the pressure
test to the whole stream so the acceleration at each join uses
the samples from both cycles. Retain the single-cycle root,
contact, hinge, clearance, pressure and planted drift limits.

On the debug run, 98 cases travelled 420 mm in 592 ticks.
Seeds 60 and 97 stopped at 140 mm when the forward extension
failed clearance. No new direction was selected during a cycle.
The longest root step was 6.006 mm. The minimum pressure margin
was 5.010 mm. The maximum drift under the 5 mm visual threshold
rose to 1.995 mm because the same contact now spans the landing
of one cycle and lift of the next. The pressure calculation
still uses the tighter 0.01 mm threshold.

The unobstructed forward and reverse checks each cover ten cycles
at 0.35 rad yaw. Require 1.4 m of travel in 1,936 ticks instead
of 2,080 with separate starts. Keep the body lowered between
the first and last transfers and compare all nine poses at every
replacement. Refuse the tenth extension and verify that the final
pose holds. A second check puts a wall across the next cycle.
Verify every originally reserved pose through the stop without
invoking the replacement callback.

The [visual replay](quadruped-replay.md) records the same trajectory for seed 48.

## Direction preview

D-449 replaces the first feasible direction with the
[departure preview](../algorithms/quadruped-stride.md#departure-direction).
Run the same grid with forward preference and a three-cycle
horizon. Require three cycles on each approach. Include the
two former early stops in the quick mirrored set. The test
keeps the D-448 pressure, joint, clearance, contact, drift
and root step assertions through both rolling joins.

Check zero horizon, both preferences on equal scores and a
forward wall which permits exactly the first cycle. One-cycle
preview must keep forward preference. With three cycles the
same geometry must offer reverse first. Refuse it and check
the forward fallback. Enclose both ends to test tied partial
paths and both host refusals. An occupied start must never
reach the callback. Add a wall to the chosen reverse path
after planning. Confirm the new geometry blocks extension
before a replacement reservation and allows the original exit.

On a clear preferred path the departure now checks three cycles
instead of one. If both directions need scoring, the worst case
is six cycle checks. The two live extensions still pay for one
fresh check each. No advance booking of the full 420 mm is needed.

In the D-449 debug replay all 100 approaches completed 420 mm
in 592 ticks. Nine travelled backwards. The only changed
departure rows were seeds 60 and 97, both switching to reverse.
Peak root step was 6.006 mm, peak near-ground cap drift 1.995 mm
and minimum pressure margin 5.010 mm. The seed 48 recording was
byte-identical to D-448. The extra checks use the present hull
pose and cannot predict later traffic.

## Moving hull forecast

Run the D-450 checks with the following command.

```sh
cargo test --offline -p osage-world-paris --features road-animation --lib --test road_impact forecast -- --nocapture
```

A half turn sweeps a corner through a probe with both endpoints
clear. A second probe clears the 120-tick rise but fails during
the 30-tick hold. With a standing rig at 5 m, an approach at
2 m/s blocks the stride before reservation. Rest, retreat and
a lateral offset of 1.6 m permit it. At 8.5 m and 0.9 m/s the
preferred reverse path clears one cycle. Starting the next
forecast at tick 192 exposes the conflict and selects forward.
See the [forecast](../algorithms/recovery-chassis-forecast.md)
for the constant velocity assumption and cost.

With the forecast enabled, all 100 distinct side trials completed
three cycles, nine in reverse. Peak root step remained 6.006 mm,
peak near-ground drift 1.995 mm and minimum pressure margin
5.010 mm. The seed 48 recording matched D-448 byte for byte.
Count each seed once because focused tests replay selected seeds.
