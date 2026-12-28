---
type: Attested Computation
title: Pedestrian impact on a movable bonnet
description: Two fixed-step simulations use the same imported rig and car body. A geometric check measures contact timing, overlap and lift-off.
status: draft
tags: [oracle, physics, replay]
runtime: shell
parameters:
  - { name: actor-rig, type: path, required: true }
  - { name: out, type: path, required: true }
executor:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/compare-impact.py
  receipt: [case, engines]
attester:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/impact_geometry.py
generated: { by: "OpenAI/Codex", at: "2026-12-18T03:12:47Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Computation

From the repository root, build the city binary and import the original example rig. Run the two drops on the same build.

```sh
cargo build --release -p osage-ville-paris
python3 tools/object-convert/convert.py --id pedestrian \
  --fragment tools/object-convert/fixtures/pedestrian.yft.xml -o /tmp/pedestrian.glb
python3 worlds/ville-paris/compare-impact.py bench/out/ville-paris/impact --actor-rig /tmp/pedestrian.glb
```

The run writes a CSV and a JSON receipt per solver and one combined `impact.json`. Each solver repeats its trace in a new process. The comparison checks the digests of the actor, sector, replay and trace, the part table and the step counts. The parked and moving routes use the same articulated pedestrian. The car body is a freely moving 1,250 kg box. Its initial speed along the road is 0 or 2.8 m/s. [Inputs](https://github.com/smichea/osage/blob/main/worlds/ville-paris/fixtures/bonnet.json)

Add `--native-response` to the comparator to measure the contact on the native clock. The comparator can use the built-in human when `--actor-rig` is omitted. The underlying `ville-paris --physics rapier --actor human --replay worlds/ville-paris/fixtures/bonnet.json --impact-response` writes the poses and velocities directly. It retains observations for up to 50 ms on either side of the first bonnet manifold (rounded up to whole substeps where needed), its contact rows and the state at the matching public tick.

# Measurements

The first reported contact gives the earliest solver substep with a recorded part touching the bonnet. Time in seconds is `(tick − 1 + substep / 4) / 60`. The solver solves at 240 Hz. The ordinary trace records the part and box poses at 60 Hz. The optional impact window records them at 240 Hz.

For each sphere or capsule, transform its centre and axis into the moving box frame. Outside the box, minimise squared distance from its centre segment to the box across the intervals where the closest feature stays fixed. Subtract the capsule radius. If the centre segment intersects the box, take the shortest separating translation using the three box axes and the normals formed by crossing the segment with each box edge direction. Include the capsule radius in this depth. The greatest overlap across the recorded limbs and poses gives peak sampled penetration in metres. Orientation, edges and corners enter this check. It also works when the solver stops emitting contact events while resting. [Analytic checks](https://github.com/smichea/osage/blob/main/worlds/ville-paris/test_impact.py)

Whole-body rebound measures the greatest rise of the mass centre along the moving top-face normal from the last recorded contacting pose. It requires all limbs to clear the box by more than 1 mm, the mass centre to stay over the top face and a positive change of height. Another surface contact or an exit past the edge ends the observation. A null result records no qualifying lift-off. A limb can bounce on its own. Events or peaks between pose samples require a higher sampling rate.
The city can also initialize the same rig from two animation samples at the moment it becomes passive. A separate hinge oracle checks the initial velocities and momentum. [Animated ragdoll](/algorithms/animated-ragdoll.md)

## Measuring the relative velocity of the surfaces

A foot can rotate before its centre stops descending. Its nearest point on the bonnet can move from the toe toward the heel. At both ends of the first reported collision substep, the oracle independently finds the closest points on each capsule and the oriented box. It projects the relative centre velocity and both angular contributions onto the outward normal. For a line of equally close points along a flat face, the two end speeds bound the result. When the capsule spine intersects the box, the oracle takes a minimum separating translation and reconstructs both surface points on that plane. [Geometry and velocities](https://github.com/smichea/osage/blob/main/worlds/ville-paris/impact_geometry.py)

The receipt distinguishes the first native contact report from the first sampled geometric touch within the observation window. A positive separation can accompany a speculative contact. For each reported manifold point it also gives the end-of-step velocity field at that world location. This preserves the distinction between the solver's chosen point, the current geometric witness and a material point carried along by the rotating foot. For each route, it measures peak overlap over 25 ms and 50 ms starting at the earlier of the two native contact reports. It records a null peak when a captured window is incomplete. The comparator checks the input digests, first-contact interval and part set, and the float32 pose and velocity of every limb and the box at the public boundary. [Comparator](https://github.com/smichea/osage/blob/main/worlds/ville-paris/compare-impact.py)

## Sustained penetration on a supported moving box

The Bir-Hakeim grid supplies 100 incoming conditions and repeats each with a parked and a moving bonnet. A native-step instrument samples all 15 limbs and the freely moving box at 240 Hz. It preserves the ordinary 60 Hz solver configuration and exposes the poses after each internal advance. On 400 drops and four central controls, grouping four advances reproduced every measured position, orientation and velocity in the release executable's 97,364 poses, and the same first contact substep in all 404 cases. The independent segment-to-box calculation uses each limb's surface, including edges and corners, even on steps without a reported manifold. A run counts consecutive samples of the **same limb** deeper than 20 mm. [Grid generator](https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-bonnet.py) · [Independent geometry](https://github.com/smichea/osage/blob/main/worlds/ville-paris/impact_geometry.py)

Rapier uses the contact stiffness of fixed terrain when the free box has received a supporting impulse from the terrain and a limb is already deeper than the native linear slop. It measures the current overlap and the relative velocity of the two surface points. If the overlap is approaching the native prediction distance within a step, it switches stiffness for that solve. The ordinary compliance returns for shallow contacts. Both rigid bodies keep their mass, inertia, velocity and friction response. [Physics implementation](https://github.com/smichea/osage/blob/main/crates/osage-dynamics/src/rapier.rs) · [Loaded-foot regression](https://github.com/smichea/osage/blob/main/crates/osage-dynamics/tests/contacts.rs)

| Rig and initial box motion | Peak overlap before → after | Longest run above 20 mm, before → after | Drops with at least three consecutive samples, before → after |
| --- | ---: | ---: | ---: |
| Built-in human, parked | 25.52 → 21.38 mm | 10 → 2 | 4 → 0 |
| Built-in human, moving | 25.71 → 22.46 mm | 5 → 2 | 3 → 0 |
| Imported pedestrian, parked | 25.84 → 20.75 mm | 10 → 2 | 3 → 0 |
| Imported pedestrian, moving | 25.42 → 20.31 mm | 5 → 1 | 2 → 0 |

With the contact stiffness change alone, the central `moving` route retained its full trajectory, including a peak of 11.44 mm for the built-in human and 10.67 mm for the imported pedestrian. The first reported contact is on both feet at 0.3875 s. At that revision, the central human settled at 19.13 s and the imported rig at 5.35 s. Settling requires every limb to stay below 0.10 m/s and 0.25 rad/s for at least half a second. The rigs remain passive throughout this measurement.

The same revision increased the built-in human’s settling time on `moving-8-0` from 3.65 to 19.98 s and on `moving-9-0` from 6.65 to 20.58 s. On `parked-9-0` it reaches rest at 4.70 s for the first time in the 60 s observation. The seven affected seeds and two central controls were also checked on the imported rig. All nine of its trajectories still settled within 60 s. On every sampled frame of all 18 runs the mechanical energy of the actor and bonnet stayed at or below its initial level. The largest rise between adjacent frames increased from 3.02 to 8.33 J for the built-in human and from 2.35 to 3.10 J for the imported rig.

Two sets of nine paired runs timed the ordinary 60 Hz public step, including loading inputs and constructing the eight worlds. On a logical processor that was 98.5% idle before timing, the median paired increase was 0.0057 ms (0.42%), with quartiles of +0.0027 and +0.0188 ms. The other processor, 73.5% idle before timing, recorded +0.056 ms (1.88%) with quartiles of +0.029 and +0.070 ms. The local benchmark receipt, `bench/out/ville-paris/bonnet-comparison-now/penetration/receipt.json`, contains the individual timings, rest times and geometric measurements.

## A free hand after the forearm finds support

On the offset moving-bonnet drop, the supported left forearm had almost stopped while the hand continued to rotate. The left hand was the fastest limb in 708 of the 732 sampled frames that exceeded the angular threshold between 6.65 and 20.58 s. The hand received no direct contact in that interval. [Solver and joint tree](https://github.com/smichea/osage/blob/main/crates/osage-dynamics/src/rapier.rs)

D-184 checked the tree’s movable terminal joints at each native substep. A terminal body qualifies after a full sleep interval with no contact impulse on that body. Its parent must have been slow for the solver’s sleep interval and must currently carry a reaction opposing gravity. For these inputs the interval is 0.5 s. On the free angular axes a viscous joint motor targets zero relative angular velocity. Its rate is √(g/L), where L is the greater of the child anchor distance from its centre and its bounding sphere radius. Losing eligibility removes the motor. Joint limits and the current angle remain free to determine the pose. [Supported pendulum regression](https://github.com/smichea/osage/blob/main/crates/osage-dynamics/tests/contacts.rs)

| Built-in human route | Rest before damping | Rest with damping |
| --- | ---: | ---: |
| Moving, centred | 19.13 s | 3.33 s |
| Moving, offset 8-0 | 19.98 s | 4.55 s |
| Moving, offset 9-0 | 20.58 s | 4.07 s |
| Parked, offset 8-0 | Beyond 60 s | Beyond 60 s |

At 60 Hz, rest starts at the first of 31 consecutive observations below 0.10 m/s and 0.25 rad/s for every limb. In all 17 of the 18 runs that reached the threshold, this first window also began the interval of uninterrupted rest through 60 s. The nine imported-rig rest times were unchanged. On the four-second grid, each of the 400 drops retained its peak overlap and longest sequence above 20 mm. Every first contact kept its limbs and native timestep. A separate animated wrist swung through 29.28° before touching the bonnet. All 15 limb poses matched the earlier solver bit for bit throughout that flight. In a frictionless supported two-body joint, the same initial relative spin fell from 1.400 to 0.045 rad/s by one second with damping. Under common rotation the two solvers produced identical poses and impulses.

A paired CPU benchmark ran eight six-second routes on one logical processor, including input loading and world creation. Over nine alternating pairs the median paired change was −0.172 ms per public step (−8.17%), with quartiles of −0.215 and −0.155 ms. This measures the full trajectories, including earlier rest on three of them. The individual timings are in `bench/out/ville-paris/settling-next/qualification/final/cost.json`.

## An entire arm hanging over the edge

On the parked route at grid row 8, column 0, the built-in human's chest stays on the bonnet with all three left-arm segments in the air. With terminal-joint damping alone, the left hand still moved at 0.289 m/s and rotated at 1.036 rad/s at 60 s. The twelve other segments already stayed below the rest thresholds from 4.183 s. The Rapier adapter now uses the mass and inertia carried by a joint to damp a whole suspended branch. In the corrected replay, the fifteen segments first reach lasting rest at 6.633 s. The chest is still supported and all three arm segments are still clear of contact in every observation from 30 to 60 s. [Branch algorithm](/algorithms/hanging-ragdoll-branches.md)

The 60 s panel repeats nine drops on each of the two rigs. The imported pedestrian on the moving route at row 9, column 0 settles at 3.450 s, down from 3.800 s. The other sixteen runs reproduce every previous public pose and velocity of the pedestrian and bonnet. All eighteen runs now meet the rest criterion. The 404 four-second drops kept the same first-contact step and limbs, peak overlap and longest run above 20 mm at 240 Hz. Later poses changed in 129 of those drops. The largest peak remained 22.456 mm, with no limb beyond 20 mm for more than two consecutive steps.

The finite-ledge test also checks the equilibrium against gravity. Two 0.45 kg capsules hang from a hinge on a supported base. The peak relative angular speed is 8.20 rad/s over the first 0.5 s before and after the change. With compound-branch damping the three bodies reach lasting rest at 0.817 s and the branch's final angle is 0.18° from the downward vertical. A second fixture keeps a distal segment pressed against a frictionless plane and checks that its freely turning vertical hinge retains its motion. [Contact fixtures](https://github.com/smichea/osage/blob/main/crates/osage-dynamics/tests/contacts.rs)

Two 60 s controls ran the same built-in rig through the Jolt adapter. On the parked route at row 8, column 0, Jolt first hit the bonnet with both feet at 395.833 ms and settled at 10.867 s. On the moving route at row 9, column 0, it first hit at 404.167 ms and settled at 11.100 s. The last Jolt contact records in each drop put the chest on the street and the right foot against the bonnet. Rapier settled at 6.633 s and 4.067 s on the same respective inputs. The two adapters can reach different resting poses.

Six alternating CPU pairs on one logical processor timed the public replay, including writing its trace. On the built-in human's parked edge case, median process CPU time fell from 4.77 to 1.28 s for 60 s of simulation. On the imported control with identical poses, median process time was 1.15 s for both builds. Its median physics step across runs rose from 32.8 to 44.3 µs. A separate 552-step control in flight showed no consistent process-level improvement. Earlier sleep accounts for the large saving on the affected drop. Individual pairs are in `bench/out/ville-paris/settling-followup/audit/cpu/result.json`.

## Two feet striking a supported bonnet

In two offset drops of the built-in rig, the first report moved one 240 Hz step earlier after splitting the step at the inward crossing (D-188). Both feet now appear at 395.833 ms on the parked bonnet and at 404.167 ms on the moving bonnet. The table uses the left foot for velocity and all fifteen limbs for penetration. Peak depth covers the same clock interval for all builds, from those instants through 25 ms later. [Supported impact algorithm](/algorithms/supported-box-impact.md)

| Native joint limits and route | Left-foot velocity before | Left-foot velocity after | Peak depth before | Peak depth after | Jolt peak |
| --- | ---: | ---: | ---: | ---: | ---: |
| Parked, row 8 column 0 | +0.313 m/s | +0.0068 m/s | 21.38 mm | 13.48 mm | 7.55 mm |
| Moving, row 9 column 0 | +1.582 m/s | +0.0011 m/s | 19.92 mm | 18.29 mm | 7.60 mm |

In these two runs Jolt reported contact while a positive gap remained. Its closest points were still approaching at 3.62 and 3.18 m/s respectively. The first sampled overlap occurred one boundary later. A separate leaning two-link test shifts the start height across eight phases of the native step, checks a material with positive restitution, and repeats a crash after the whole rig has cleared the support. A streaming regression removes the road page from under a resting box and checks that the box falls after the page is gone. [Impact tests](https://github.com/smichea/osage/blob/main/crates/osage-dynamics/tests/supported_impact.rs) · [Page removal test](https://github.com/smichea/osage/blob/main/crates/osage-dynamics/tests/contacts.rs)

Across all 404 replays, the median absolute normal speed at the first report falls from 0.554 to 0.0033 m/s, and the 95th percentile from 0.749 to 0.0116 m/s. Each replay contributes the largest absolute value on its reported limbs. This improves on 400 replays, ties on two and rises on two. In the two outliers at parked row 9, column 8, the left foot is still 6.8–7.5 mm above the box and approaching at 4.75–4.78 m/s. The right foot has already made contact and is separating at 0.0014–0.0030 m/s. Measuring instead at the first sampled geometric overlap, on the limbs actually touching, gives a median of 0.881 before and 0.220 m/s after. That second measure improves in 241 replays, ties in two and worsens in 161. There is no missed overlap within the captured windows.

Of the 400 offset drops with native rig limits, 247 have a lower peak penetration over four seconds. The largest overall peak rises from 22.46 to 22.58 mm. A limb passes 20 mm on eleven drops, up from eight, and every such excursion ends within two 240 Hz intervals. The largest individual increase is 8.11 to 20.56 mm on the imported rig's parked row 8, column 7. Across those 400 drops and four central controls, 98 first reports advance by one substep and 306 keep their original times. Every first report retains its set of limbs.

Over the eighteen 60 s runs with native limits, seven settle earlier and eleven later. The longest time to lasting rest falls from 11.28 to 7.33 s. The imported rig on moving row 9, column 1 takes 6.25 s instead of 3.35 s. Settling at a given time and maintaining contact depth during the first impact measure different properties.

Nine alternating before/after pairs used the same logical processor for each run, including recording the public CSV. For four 4 s routes in one process, the median paired CPU change was +5.26% on the built-in human and −9.62% on the imported rig. On a 60 s centred parked drop with the built-in rig it was +12.00%. The median step rose from 59.7 to 110.0 µs on that run. The Jolt and flight-only controls retained byte-identical traces and their CPU intervals spanned zero. The group comparison includes the physics, the different trajectories and the trace writer. Individual pairs are in `bench/out/ville-paris/first-response/timing/measured/summary.json`.

On that parked route, all poses of pedestrian and box stayed fixed and all velocities were exactly zero from 20 through 60 s. Nine more paired runs subtracted the cost of recording the 20 s prefix from the cost of recording all 60 s. Across those 2,400 additional quiet ticks the median paired increase was 27.2 µs per tick (nominal 96.1% interval +9.2 to +156.0 µs). The traces contained 88 contact rows per tick before and 80 after. This estimates the marginal cost of a quiet public replay, including CSV serialization. The measurement does not isolate the detector's own cost. Inputs and raw pairs are in `bench/out/ville-paris/first-response/timing/quiet-slope/summary.json`.

## Physics cost after the rig falls asleep

To time the public rigid step, run `ville-paris --physics rapier --actor human --replay worlds/ville-paris/fixtures/bonnet.json --route parked --time-physics-from 120`. The first 120 ticks advance the world. The timer covers each remaining call to the public step. The output includes the initial and final poses and contacts, the count of sampled ticks where all velocities were exactly zero and the total contact rows. Supply a longer replay to inspect a late interval. [City command](https://github.com/smichea/osage/blob/main/worlds/ville-paris/src/physics.rs)

The late window is reproducible from the bundled fixture. Set both the route length and its final camera keyframe to 3,600. The timing report goes to standard output.

```sh
jq '.routes = [.routes[] | select(.id == "parked") | .ticks = 3600 | .camera[-1].tick = 3600]' \
  worlds/ville-paris/fixtures/bonnet.json > /tmp/ville-paris-parked-60s.json
target/release/ville-paris --replay /tmp/ville-paris-parked-60s.json \
  --physics rapier --actor human --time-physics-from 1200
```

On the central parked drop extended to 60 s, all fifteen limbs and the bonnet remained motionless throughout the final 2,400 ticks. Nine alternating before/after pairs on one logical CPU gave the following medians. The CPU costs include contact collection in the public step. To measure the marginal cost of the command writing the trace, subtract the 20 s run from the 60 s run in each paired block.

| Cost per 60 Hz tick | D-188 | D-189 |
| --- | ---: | ---: |
| Physics CPU during seconds 0–4 | 1,972 µs | 1,888 µs |
| Physics CPU during seconds 20–60 | 98.1 µs | 24.2 µs |
| Physics elapsed p95 during seconds 20–60 | 110.7 µs | 27.3 µs |
| Marginal CPU with CSV during seconds 20–60 | 360.5 µs | 273.4 µs |

The corresponding median paired CPU savings were 75.7% for physics alone and 25.1% for the recorded command. Both builds produced the same 55,808,945-byte trace. In the independent wake test the two bodies fell on the first tick after removal of their support and landed on the new surface. Across seven observation sequences, 91,750 contact witnesses and 9,558 impulse measurements matched the previous build, including their order. [Sleeping-contact algorithm](/algorithms/resting-contact-witnesses.md) · [Regression fixture](https://github.com/smichea/osage/blob/main/crates/osage-dynamics/tests/resting_contacts.rs)

## Load transfer on offset landings

Drop the integrated and imported pedestrians on 202 release positions and velocities each in the resident city. Measure the deepest capsule overlap with the oriented bonnet at 240 Hz for four seconds. With the D-189 solver the mean of the per-route maxima was 14.37 mm for the integrated rig and 14.53 mm for the imported rig. Refining the loaded interval (D-190) gives 10.50 mm and 11.76 mm. The respective maxima across routes drop from 22.58 to 19.84 mm and from 20.56 to 19.02 mm. The same limbs report first contact at the same configured substep on all 404 runs. Fifty trajectories have over 1 mm more peak overlap. The largest increase is 11.03 mm on the imported rig.

Both versions reached and held rest in all twenty-two 60-second controls. The slowest integrated case takes 10.77 s with refinement, up from a maximum of 7.33 s across those controls. For the imported rig the maxima are 6.07 s and 6.25 s respectively. The city regression follows both feet over the top face in the first 25 ms on two offset drops and requires penetration below 20 mm. It then advances another 15 seconds and checks that the rig and bonnet have remained motionless for at least half a second. [Regression fixture](https://github.com/smichea/osage/blob/main/worlds/ville-paris/src/physics.rs) · [Algorithm](/algorithms/supported-box-impact.md)

In seven alternating paired CPU measurements of the production physics on the resident sector, the median cost per public tick during the first four seconds rose from 1.88 to 1.98 ms on the central drop and from 1.26 to 1.41 ms on the offset drop at (0.125, 10.425, 6.75) m. Between 20 and 60 seconds the corresponding values were 24.3 to 29.4 µs on the centre and 25.5 to 23.8 µs on the offset. The driver calls the public physics step without serializing poses.

## Suspended road chassis

The [Paris impact scene](../modules/paris-road-impact.md) starts with
the regional chassis on a flat dry mesh. Run from the repository root with

```sh
cargo test --offline --release -p osage-world-paris --features road-impact --test road_impact -- --test-threads=4 --nocapture
```

The [test](https://github.com/smichea/osage/blob/main/worlds/paris/world/tests/road_impact.rs)
lets the suspension settle for 30 road ticks before setting the speed
to 0 or 2.8 m/s along +Z. Both runs for a given seed use the same initial
pedestrian pose and velocity. The 10 by 10 grid varies the lateral offset,
drop height, forward offset and incoming velocity of the 15-part built-in
rig. The initial foot position lies over the front half of the 4.1 m hull.
Each case runs for 240 public ticks with eight substeps per tick.

The first positive normal impulse marks a loaded step. At this step
the test subtracts gravity from the momentum change of all limbs and
subtracts gravity and four wheel loads from the chassis momentum change.
The vertical residual is the magnitude of the sum of those two remaining
impulses. It is specific to the flat road and the actor being clear of the
ground. The [isolated pair](../modules/osage-dynamics.md) remains the
separate test of momentum conservation without external forces.

Starting two substeps after the first positive impulse, the test transforms each
capsule into chassis coordinates and projects its lowest point onto
the octagonal top, including the clipped corners. The depth metric
covers the upper face only. The hinge check at four seconds measures
off-axis swing and twist outside the elbow and knee ranges. It does
not measure every joint or certify recovery. The first contact witnesses
also report local anchors, outward normals and impulse magnitudes.

On 16 December 2026 both sets of 100 drops passed on dry asphalt.
The first positive impulse occurred between substeps 158 and 215 in
each set. The table shows maxima across seeds.

| Initial speed (m/s) | Upper face depth (mm) | Final elbow or knee error (degrees) | First vertical impulse residual (N s) |
| ---: | ---: | ---: | ---: |
| 0 | 13.3985 | 0.02145 | 0.000283 |
| 2.8 | 16.0924 | 0.04644 | 0.000288 |

For parked seed 44 at 240 Hz the default contact settings gave
26.97 mm of overlap. Applying the static contact stiffness reduced
this to 22.75 mm. Doubling the substep rate and the static contact
frequency together reduced this case to 7.91 mm. These settings apply
only to the impact scene. The ordinary driver still steps at 60 Hz.

## Animated departure

The suspended chassis command above also runs the
[animated cases](https://github.com/smichea/osage/blob/main/worlds/paris/world/tests/road_impact/animated.rs).
For just these cases add `animated::` immediately before the standalone
`--` in the command. The constructed samples are one 60 Hz interval apart.
A 4 mm local translation combines with 0.26 m/s of frame velocity for a
0.50 m/s lateral root velocity. The left forearm rotates at −2.4 rad/s.
The hand follows the forearm. Reversing sample order by name and flipping
the earlier quaternion signs preserve all 14 anchor velocities.

The [posture motors](../algorithms/road-posture-release.md) use a nominal
response rate of 36 rad/s, damping gain 72 and a torque cap of 45 N m
per driven axis. At 12 rad/s the elbow drifted 0.29420 rad before the
chassis contact. The trial uses a 0.15 rad bound on this drift, separate
from the Q12 settled hinge limit. Both runs below start with a 2.8 m/s
car. The road control places the actor 4 m to the side.

| Landing | First release substep | Peak elbow drift in flight (rad) | Final hinge error (degrees) |
| --- | ---: | ---: | ---: |
| Chassis | 187 | 0.10374 | 0.00196 |
| Road | 258 | 0.10376 | 0.00087 |

Both runs on 16 December 2026 passed through 48 release samples and
remained passive through the end of four seconds. The chassis run reached
14.708 mm upper face depth after the first two impact substeps. The road
run had no chassis witness. These cases use authored pose samples and do
not demonstrate live pedestrian capture or a return to animation.

## Grounded recovery

Run the [grounded rise trials](https://github.com/smichea/osage/blob/main/worlds/paris/world/tests/road_impact/recovery.rs)
from the repository root with

```sh
cargo test --offline --release -p osage-world-paris --features road-impact --test road_impact recovery:: -- --test-threads=4 --nocapture
```

On 16 December 2026 three drops on level ground met the [recovery
conditions](../algorithms/grounded-rise.md). The first two start horizontal
at a yaw of 0.7 rad. The third uses the two-sample moving-car trial above
with the actor origin shifted 0.50 m laterally. The pedestrian contacted
the chassis, left it and came to rest on the road. Ticks start at release
from animation. The rest count includes the half-second quiet period.

| Initial condition | Rest tick at 60 Hz | Clip | Largest pelvis step |
| --- | ---: | --- | ---: |
| On back | 169 | Face up | 23.503 mm |
| On belly | 190 | Face down | 24.978 mm |
| Offset over moving car | 250 | Face down | 28.017 mm |

The last solved and first recovery transforms of all 15 bodies matched
exactly. Each rise took 120 frames at 60 Hz. At every generated frame
the lowest capsule touched the floor to within 0.1 mm and each joint's
two anchors agreed to within 0.1 mm. Both foot centres stayed within
0.1 mm horizontally during the final 36 frames. The controller refused
a new activation until a further 30 frames elapsed. The car advanced
once per frame and continued on all four wheels after handover.

Both the original passive drop and a face-up horizontal actor initially
matching the vehicle speed of 2.8 m/s remained aboard for 700 ticks.
In each case the pelvis was still travelling above 2 m/s and the
controller refused a ground recovery. Other tests refuse occupied destinations, missing or
misaligned floor levels and a path inside the bounds of either bollard
pose. Retrying a failed reservation keeps the previous vehicle clock
and all solved poses. These measurements cover generated transforms
and a standing capsule in a synthetic scene. They do not measure a
rendered skeleton or the resumption of a live network patrol.

## Walking clip

Run the five local asset tests from the workspace root with both full-body models, their binary buffers and the animation library installed.

```sh
cargo test --offline --release -p osage-world-paris --features road-animation --test road_impact clip:: -- --include-ignored --test-threads=4 --nocapture
```

The CC0 Quaternius files match the archive members in the asset manifest.
Their SHA-256 digests are
`e7fcea214ecf8855afbf910b50de6f9c7d1decfb71ca28bad8a4481452dafeb4` for
`Superhero_Male_FullBody.gltf` and
`69591853d817488edaa8fd9bf8fc1d821eaeaf789f8627b3cd23b41c4ed67997` for
`UAL1_Standard.glb`.

Across 80 intervals of Walk_Loop at 60 Hz, including the seam, the largest
part displacement was 46.46 mm and the largest turn was 0.16047 rad.
The maximum joint anchor gap was 0.24 µm.

A second trial sampled the gait at 0.25 s and one tick earlier. The walker
settled face down by tick 170. Rebuilding the 66-bone hierarchy through
contact, recovery and cooldown reproduced the 15 physical part centres
within 5.30 µm. This headless trial covers one departure phase.
## Patrol handoff

The third test in the [walking clip](#walking-clip) command runs a
FixedParisWalk region with one autonomous pedestrian on a flat grid.
After 60 accepted 1/60 s steps, the patrol crosses at (0, 0, 2.25) m.
The host explicitly activates physics with a car moving at 4 m/s.
The test checks the placement of all 15 bodies, root velocity and
agreement of the two point velocities at each of 14 joint anchors.

After 260 steps the body was at rest. The solver returned 2,390 loaded
chassis contact points over the run. These count individual solver samples
across parts and substeps, not separate collisions. The first reservation
pass refused every candidate. A second accepted the landing at
(0.583, 0, 10.660) m. Autonomous walking stayed suspended through the
fall and all 150 steps of rise and cooldown. After one further second the
same replicated pedestrian reached (1.432, 0, 9.547) m heading for its
original endpoint at (7, 0, 2.25) m. It reached that endpoint and entered
the original return leg. A second capture immediately after resume was
refused until a fresh walking step could supply the previous pose.

This checks a direct path back to the next waypoint. A blocked segment
refuses the landing. The host steps the solver twice per regional update
in this fixture.

## Predicting contact

The two [sweep](../algorithms/road-patrol-sweep.md) tests run with the
[walking clip command](#walking-clip). One attaches an exclusive observer
after each movement substep of FixedParisWalk. Starting at 4 m/s, the
car approaches a patrol crossing at Z = 3.8 m. The observer transfers
control on step 20 with an estimated 15.92 ms remaining to first contact.
The solver first loads the chassis on step 20. The patrol records exactly
20 walking steps. The car advances 60 steps in 30 regional updates.

The second test exercises five configurations on flat ground.

* A left hand overlapping a stationary hull at time zero loads that hand in the first tick.
* With two walkers at Z = 2.84 and 2.64 m the stationary car stays clear.
* At 40 m/s the same car selects the nearer walker despite the opposite spawn order. The estimate for the left hand is 6.075 ms. The first loaded substep is 4 of 8. Its four witnesses cover the forearm and hand. The solver lists witnesses in rig order within a substep.
* A numerical stress case sweeps 7 m in one step past a walker at Z = 3.5 m. Both endpoint poses are clear. The predictor finds contact at 2.627 ms. This case checks the cast only.
* A walker passing at X = 1.7 m stays under patrol control even though the swept boxes overlap.

These fixtures exercise one chassis and one active physical pedestrian.
The [spatial trial](#spatial-skeletons) covers transmission to SDK replicas. Visual inspection and multi-actor impact response remain open.

## Impact sound

Run the chassis trials, the sample replay and the episode boundary checks offline.

```sh
cargo test --offline --release -p osage-world-paris --features road-animation --test road_impact -- --test-threads=4 --nocapture
cargo test --offline --release -p osage-world-paris --features road-animation --lib road_vehicle::impact::sound -- --test-threads=4
```

For each of 240 ticks per drop the observer checks the eight native contact
intervals. It queries active pairs from the chassis side independently of
the actor-side witness list. After at least eight consecutive clear
intervals the next positive reaction must produce a cue. Compare the
expected onset substep, including absent onsets, against the public tick
result. Require finite nonnegative onset work and positive total work per
drop. The [grouping rule](../algorithms/road-impact-onset.md) also has a
fixture with two limbs, unloaded support, a seven-interval gap and an
eight-interval gap.

| Initial car speed | Drops | Loaded points | Episodes | Cues | Sum of onset work proxies |
| --- | ---: | ---: | ---: | ---: | ---: |
| 0 m/s | 100 | 987,374 | 119 | 119 | 3,236.313 J |
| 2.8 m/s | 100 | 941,454 | 105 | 105 | 2,067.181 J |

In a separate 2.8 m/s replay, the first loaded substep was 3 of tick 54.
The normal impulse was 7.8103 N·s and the work proxy was 22.6558 J.
With the Bir-Hakeim steel plate and rubber sole parameters the source
started at offset 300 at 48 kHz. The peak absolute sample was 0.135738.
A JSON round trip preserved the record and all 4,800 mono samples matched
exactly across one continuous block, 100-sample blocks and 113-sample
blocks. The fixture uses no playback device or listener model.

## Spatial skeletons

The [patrol handoff](#patrol-handoff) trial also installs the spatial
replication wrapper. Across 205 snapshots the largest local bone translation
error against the unquantised hierarchy was 1.484 mm. Every absolute
quaternion dot product exceeded 0.99999. The largest encoded component
payloads were 42 bytes for Root and 204 bytes for Limbs, before state
envelopes, ordinary transforms and transport framing. The observed modes
were release, free motion, face-up rise and cooldown. The receiver refused
mismatched clocks, foreign walker IDs, truncated bodies and zero quaternions.

The world test moves two anchors while the body holds still and then
revokes source visibility. The detail audience must follow both changes.
The [encoding](../algorithms/road-skeleton-replica.md) uses a 12 m radius
inside the ordinary nearby membership.

Run the additional session trial from the workspace root with both local
CC0 files installed.

```sh
cargo test --offline --release -p osage-paris-server --features road-animation --test impact_replica -- --include-ignored --test-threads=4 --nocapture
```

Two players joined an in-process server region. Two SDK World replicas
consumed the Welcome schemas and gateway messages. The test switched the
players between X = 4 m and X = 19 m at Z = 6 m after six updates.
Both clients saw the root throughout the twelve updates. Each received
six detail envelopes and decoded six complete 66-bone skeletons during
its near interval. The test inspected both entity enters and volatile
state values before applying them to the SDK. No detail payload was
addressed to the distant session in that interval.

The same sessions continued through rest and cooldown. After resume
both retained the original walker and removed its physical root and
detail entity. This trial uses an in-process region link. It does not
exercise transport loss, renderer presentation or a live visit.

## Physical skin

The [native pose override](../modules/paris-physical-walker.md) runs
after ordinary human animation and foot planting. Check the native build
and run the CPU skinning trial with the installed Quaternius files.

```sh
cargo check --offline --release -p osage-paris-native --bin paris --features road-animation
cargo test --offline --release -p osage-world-paris --features road-animation --test road_impact clip::fixed_patrol -- --include-ignored --test-threads=4 --nocapture
```

The trial places the visual actor at (2, 0.3, 4) m with a 1.2 rad yaw.
It recomposes the [display transforms](../algorithms/road-display-pose.md)
using parent indices from each glTF document, multiplies by the inverse bind
matrices and weights each vertex by its four joint influences. The reference
uses the uncompressed solved poses under an identity parent. Across 205
snapshots of the same crossing, fall, rise and cooldown, the largest
world-space vertex errors were as follows.

| Full body including eyes and eyebrows | Vertices per frame | Peak displacement |
| --- | ---: | ---: |
| Male | 8,483 | 0.855 mm |
| Female | 8,844 | 0.855 mm |

The same snapshots also test the distant pose. A stale detail tick gives
the same output as an absent detail. The reconstructed pelvis matches
the reference matrix within 0.00002 per element. Descendant transforms
retain the supplied local pose. This trial uses bind transforms for the
underlying animation. It checks geometry on CPU, without submitting GPU
draws, capturing pixels or measuring frame time.

## Visit driver

Build paris-server with `--features road-animation`. For an admitted
road visit with a manifest and content URL, combine `--visit-road-impacts`
with `--visit-road-vehicle --visit-fixed-walk --visit-spatial-interest`.
The server loads the installed Quaternius male body and Walk_Loop.
The [driver](../modules/paris-physical-visit.md) retains the full witness
locally and sends the sound fields to nearby observers. Run the in-process region and SDK checks with the same assets.

```sh
cargo test --offline --release -p osage-paris-server --features road-animation --test impact_replica -- --include-ignored --test-threads=4 --nocapture
```

The driver tests start the car at rest on a flat road and let the region
control both actors. Each regional tick advances the chassis twice.
On a clear road, all 180 sampled car transforms and identifiers matched
the ordinary driver exactly. Its schema omitted both impact types.

With the short drive, the pelvis was at (0.457, −0.528, 1.583) m in
chassis coordinates after 550 regional ticks. This is beneath the
floor and inside the footprint. The actor remained in physics with no
rise or return. With the deck controller on the extended road, the SDK
observed the root from ticks 85 through 299, including release, free
motion, face-up rise and cooldown. It matched 145 detailed poses by
walker and tick. The same walker returned to patrol at tick 300 with
both physical components gone and advanced over 0.30 m in the next
15 regional ticks. Both encounters produced two local cues.

### Solid wall and patrol return

The additional in-process visit places a fixed Rapier box from (1.5, 0, 6)
to (1.75, 4, 14) m beside the same road. Column 46 of the walking grid
is impassable in rows 64 through 95. The camera replays the inner X face.
The original direct-return requirement blocked the path from the landing
to the patrol goal (7, 3.5) m. Check a temporary route around the near
end, with the original goal still in place.

On 2026-12-16 the regional run with the temporary route transferred the
walker once, rose once and returned once. After 90 more regional ticks the
walker reached (2.253, 5.454) m in XZ. Every sampled footprint cleared the
box. The car left the observer's interest during this extra walk. Its
last contact record retained the original vehicle ID.

The SDK recorded 215 roots, including 75 rise and cooldown samples.
On the 72 detailed samples of that interval, the browser projected
1,080 decoded capsules onto the wall normal. Minimum clearance was
86.0 mm. This independent sample check omits three root-only packets.
The solver checks the full rise before reservation. The wall is beside
the actor. The run does not demonstrate a body striking the wall.

The separate chassis control at 6 m/s reached Z = 9.000 m on open road.
With a transverse wall at 5 m the chassis centre peaked at Z = 3.000 m.
A distant wall preserved every transform of a 121-pose rise. A 10 cm box
centred on the unobstructed head trajectory at (3.566, 0.679, 0.448) m
lay outside the standing footprint. No candidate reached reservation
and the rested scene remained available.

The mesh control uses a horizontal strip 10 cm high centred on that
head sample, with a 4 m opening between two 25 cm panels. Both panels
belong to one mesh. With the gap open, all 15 part positions and
rotations matched the unobstructed control in every one of 121 poses.
Filling the gap with two triangles blocked every reservation and kept
the actor at rest. The same outcomes held after adding 34 distant meshes,
which activates [whole rise rejection](../algorithms/grounded-rise.md#whole-rise-bounds-for-mapped-buildings).
These are constructed meshes on a level road. The [Grenelle car
trial](grenelle-road-braking.md#building-surfaces) separately exercises
the retained building data.

```sh
cargo test --release -p osage-world-paris --features road-animation --test road_impact recovery:: -- --nocapture
cargo test --release -p osage-world-paris --features road-animation --lib impact::recovery::tests -- --nocapture
cargo test --release -p osage-world-paris --features road-animation --lib return_path_preserves_patrol
OSAGE_WALL_VIEW="$OUT/wall.json" cargo test --release -p osage-paris-server --features road-animation --test impact_replica recovery_beside_a_solid_wall -- --ignored --nocapture
OSAGE_RECOVERY_FRAMES="$OUT/wall-frames" node worlds/ville-paris/visit/route/check-recovery-view.mjs "$OUT/paris.protoset" "$OUT/wall.json" "$MANIFEST"
ffmpeg -framerate 30 -i "$OUT/wall-frames/%03d.png" -c:v libx264 -pix_fmt yuv420p -crf 16 "$OUT/wall.mp4"
```

Use the [browser trial inputs](../modules/grenelle-recovery-view.md#reuse).
The images are a software replay of one regional trace. The frame rate is
the regional sample rate, independent of how fast the browser renders.

### Nearby sound

The [six-tick history](../algorithms/road-impact-snapshots.md) carries the
world point, work proxy and seed inputs. The ordinary and alternate-tick
SDK readers each reconstructed exactly the following events. Tick and
substep denote the 60 Hz chassis clock and zero-based solver interval.

| Controller | First tick / substep | Second tick / substep |
| --- | --- | --- |
| Short drive | 128 / 3 | 163 / 3 |
| Deck crossing | 169 / 6 | 238 / 7 |

For each onset, render the steel plate and rubber sole pair with the
complete server record in one block and the received event in 113-sample
blocks. All 4,800 mono samples per event matched exactly at 48 kHz.
Reading the same packet twice emitted no duplicate. A second observer
at x = 19 m received the root but no detailed poses or sound fields.
A separate cursor test rejects nine malformed batches before accepting
the corrected pair and ignoring an older snapshot.

These fixtures exercise one car and one patrol in process. They measure
source samples. Network loss, device playback, perceived latency and
rendered frames remain unmeasured.

### S6 browser voice budget

Build the sound module, then run the production facades and processors
with an in-process clock, message ports and stereo output arrays.

```sh
cargo build --offline --release --target wasm32-unknown-unknown -p osage-sound-web
r=worlds/ville-paris/visit/route
node "$r/check-voice-budget.mjs" target/wasm32-unknown-unknown/release/osage_sound_web.wasm
node "$r/check-courtyard-audio.mjs"
```

Offer nine requests to every bank on all three graphs in nine
successive 128-frame quanta at 48 kHz. Count worklet start receipts,
excluding queued requests. Verify bounded finite PCM, audible output
on each graph, no further starts over 32 quanta, silence on reset and
the same capacity after reuse. A numbered footfall including its
pending sole occupies one voice. The local and fixed queues retain
the ninth request until reset here. Ground and impact overload drops
the new request. The [source roles](../modules/osage-sound-web.md#s6-voice-allocation-review-2026-12-16)
close the unused banks.

| API | Local steps | Nearby steps and impacts | Courtyard | Total |
| --- | ---: | ---: | ---: | ---: |
| General, all banks challenged | 8 | 24 | 24 | 56 |
| S6, same requests | 8 | 16 | 8 | 32 |

On 2026-12-16 three Node runs each gave these counts before and after
reset. The 56-voice load deliberately calls unused methods. Ordinary
S6 already used the four intended banks. Time the three consecutive
process calls per block after admission, excluding PCM inspection.
Across six S6 passes the nearest-rank p95 ranged from 0.201 to
0.330 ms and the maximum was 1.589 ms. The general graph ran first,
so these timings include different warmup states. The synthetic test
does not measure device scheduling, other scenes or live T1 performance.

### Continuous car in Web Audio

On 2026-12-16 the [road graph](../modules/paris-road-web-audio.md) admitted
eight local steps, seven nearby steps, eight impacts, one continuous car
and eight courtyard voices before and after reset. A separate worklet
receipt counts the car when it starts. In one Node 26.12 run the two
32-block passes gave p95 render times of 0.288 and 0.214 ms with a car,
versus 0.467 and 0.393 ms with the eighth nearby step. The road graph
ran last. Ordering and warmup preclude a speedup claim.

The [native reference](../modules/paris-road-native-audio.md#native-vehicle-checks)
uses entity 4 at 15 m/s and 3.43 m to the right. Render dry, wet,
dry with 8 kW lateral dissipation, then dry with 8 kW of [wall scrape](../algorithms/wall-scrape.md) alone. Across 2,048 stereo frames per case
the peak absolute sample difference was 4.47e-8 for both Node and
Chromium 155.0.8059.84 against a 1e-5 limit. Each first arrival was
frame 480. Chromium was silent from frame 4,864 through 6,143, the
first full blocks after the 100 ms deadline. Offline rendering waits
for the processor to admit the control before starting its clock.
The SDK test separately exercises marker selection, repeated ticks,
a six-step gap and leave. This does not measure live network or device
timing.

Run the voice budget check above, then use an absolute PCM path in a
writable output directory. The native test writes interleaved little
endian float32. The Chromium trial uses the local visit server.

```sh
export OSAGE_TEST_CAR_PCM="$OUT/vehicle.f32"
cargo test --release -p osage-paris-native --features road-audio --bin paris continuous_car_follows_sdk_camera_and_visit
r=worlds/ville-paris/visit/route
d=$(dirname "$(ls -t target/release/build/osage-world-paris-*/out/impact_descriptors.bin | head -1)")
node "$r/check-road-audio.mjs" target/wasm32-unknown-unknown/release/osage_sound_web.wasm "$d/impact_descriptors.bin"
node "$r/check-impact-sync.mjs" --car "$OSAGE_TEST_CAR_PCM" "$OUT"
```

### Web Audio

Use a local build of the SDK and the descriptor set from the Paris world.
The following commands run from the workspace root with the dependencies
already installed. The Chromium trial uses a temporary profile, an inline
worklet and OfflineAudioContext. It needs no audio output device.

```sh
cargo build --offline --release --target wasm32-unknown-unknown -p osage-sound-web
node_modules/.bin/buf build worlds/paris/world/proto --config '{"version":"v2","modules":[{"path":"worlds/paris/world/proto"},{"path":"spec/proto"}]}' --as-file-descriptor-set -o target/paris-audio.protoset
node worlds/ville-paris/visit/route/check-road-audio.mjs target/wasm32-unknown-unknown/release/osage_sound_web.wasm target/paris-audio.protoset
python3 worlds/ville-paris/visit/route/check-road-worklet.py
```

The [route receiver](../modules/paris-road-web-audio.md) test feeds
serialized entry and state messages through the TypeScript SDK. Check
malformed batches, duplicate detail, a new welcome, IDs above the exact
Number range and two strikes in one batch. The worklet test checks a
muted path, stale delivery, reset, disposal and refusal of a ninth voice
until capacity returns.

For the event 3/2/169/6 place the source 3.43 m to the right. At 48 kHz,
600 frames of substep offset and 480 of propagation precede the attack.
The first right sample above 1e-8 was frame 1,081 in each of five
Chromium renders. The 4,800-frame right channel had squared sample sum
0.00784205. The left sum was below 1e-30. These measurements begin on
the offline render clock after worklet acceptance. The Q18 displayed
event to loopback p95 remains unmeasured.

### Native captions

Run the [listener](../modules/paris-native-contacts.md) tests without a device.

```sh
cargo test --offline --release -p osage-paris-native --features road-animation --bin paris net::contacts::tests
```

Check eight sectors, a rotated view, vertical separation and the near-eye case.
Feed malformed and valid detail through the SDK. Re-enter the walker under
a different entity and turn the camera. The caption must keep its original
bearing and expire 1.8 seconds after presentation. Disconnect clears it.
An expired packet followed by its duplicate must remain silent and invisible.
The audio test below also checks that the same accepted contact produces a
right-hand caption and exactly one queued strike.

The stride tests exercise the local controller, an empty owner, a passer-by
and another player through SDK messages. Only the player should produce a
step. Check that a long gap, a teleport or a re-entry cannot trigger a heel,
that an out-of-range stride is consumed and that impacts preempt steps.

### Native audio

Build the Paris client with the `road-audio` feature and pass `--road-audio`
for interactive playback. The [native listener](../modules/paris-road-native-audio.md)
reads the nearby skeleton and timestamps its receipt on the network
thread. Its source test uses a Bevy camera marker, the same native
producer and the rodio iterator. It never opens a device.

To compare both source streams, build the WebAssembly module and
descriptor set as in [Web Audio](#web-audio), then run the following
commands in the same shell.

```sh
export OSAGE_TEST_ROAD_PCM="$PWD/target/paris-road-test.f32"
export OSAGE_TEST_STEP_PCM="$PWD/target/paris-road-test.step.f32"
cargo test --offline --release -p osage-paris-native --features road-audio --bin paris net::audio::tests -- --test-threads=4 --nocapture
node worlds/ville-paris/visit/route/check-road-audio.mjs target/wasm32-unknown-unknown/release/osage_sound_web.wasm target/paris-audio.protoset
unset OSAGE_TEST_ROAD_PCM OSAGE_TEST_STEP_PCM
```

Compare a single numbered limestone step at 2.5 m/s, 3.43 m to the
right, over 160 stereo blocks. Require a peak difference below 0.00001.
Fill eight left-hand step voices and require a concurrent right-hand impact
to remain audible. A visit reset must also clear the footstep channel.

For the impact check both channels over the first 4,800 frames at 48 kHz. Require a
peak absolute difference below 0.00001. Reverse the camera and require
the dominant channel to switch. A repeated packet must leave only one
queued strike. After resetting the visit, let the current output block
finish and check that the next one is silent. Reject expired messages
before scheduling and again on the mixer thread.

The native test module also runs in a headless harness with the SDK,
the world, Bevy's application and transform APIs, the sound engine and
rodio. In that run, both streams first crossed 1e-8 on the right at
frame 1,081. The largest absolute difference across 9,600 values was
6.99e-10. This comparison uses the Wasm worklet under Node and the
native source before device resampling. The Chromium trial above checks
the worklet separately. Neither run measures a live output device.

### Impact through the passage

The [passage](../modules/paris-acoustic-passage.md) is available when
the impact visit includes a door journal and a verified doorAcoustics
object. Set OSAGE_TEST_PASSAGE_MANIFEST to the absolute path of the
courtyard manifest. The test opens a temporary journal in process.

```sh
cargo test --offline --release -p osage-paris-server --features road-animation --test impact_passage -- --ignored --test-threads=4 --nocapture
```

With Grenelle manifest
`657aec7518d4a605ef37c674b5f14f90036e4328e085e2f36811db920e7e7210`,
the SDK received a 509-byte Passage on the same entity as the door
state. The authored source and listener saw the three material bands
with the leaf closed and unit energy with it open.

For the controlled fixture use the native audio commands above, setting
`OSAGE_TEST_DOOR_PCM="$PWD/target/paris-road-test.door.f32"` on the Node
command. The native test writes this second file alongside the first one.
The source and listener are 1.05 m from the aperture on opposite sides.
Compare 400 stereo blocks per pose. Project the whole left signal onto
each band centre and compare the closed/open pressure ratio in dB with
ten times the base-ten logarithm of the energy fraction.

| Hz | Target dB | Worklet dB |
| ---: | ---: | ---: |
| 250 | −6.021 | −6.041 |
| 1000 | −13.979 | −13.946 |
| 4000 | −26.021 | −25.931 |

The two native renders and the two worklet renders differed by at most
1.76e-8 over 204,800 interleaved channel samples. The native broadband
closed/open difference was −6.0346 dB for this strike. Removing the
door entity restored exactly the open-door samples.

The mapped geometry check and the controlled waveform check use
different scenes. Neither requires playback on a physical output.

## Connected courtyard arrival

The optional [connected cook](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/courtyard-door-authoring.md#connected-courtyard-arrival)
uses the same hinge and source as the short trial. Run from the repository
root with the release object inspector, built SDK and Chromium available.

```sh
bench="$PWD/bench/out/agent-roadmap/grenelle-door-acoustics"
source_manifest="$bench/store/manifests/d5a57cb274a5d18ca8a1fe611bbdcb57329c36cda3b9f68c4ff6d559eb0ea452.json"
out="$bench/connected"
v=worlds/ville-paris
r="$v/visit/route"
export OSAGE_TEST_PASSAGE_MANIFEST=$(python3 "$v/bundle-door-acoustics.py" --connected-court "$source_manifest" "$out")
export OSAGE_TEST_PASSAGE_REPLAY="$out/arrival-replay.json"
python3 "$v/check-courtyard-door-geometry.py" "$OSAGE_TEST_PASSAGE_MANIFEST" "$source_manifest"
node "$r/check-courtyard-audio.mjs" "$OSAGE_TEST_PASSAGE_MANIFEST"
cargo test --release -p osage-world-paris -p osage-paris-server --features road-animation --test road_passages --test impact_passage -- --include-ignored --nocapture
export OSAGE_TEST_ARRIVAL_PCM="$out/arrival.f32"
cargo test --release -p osage-paris-native --features road-audio --bin paris mapped_arrival_replays_the_regional_leaf -- --ignored --nocapture
cargo build --release --target wasm32-unknown-unknown -p osage-paris-passage-web -p osage-sound-web
d=$(dirname "$(ls -t target/release/build/osage-world-paris-*/out/impact_descriptors.bin | head -1)")
w=target/wasm32-unknown-unknown/release
node "$r/check-road-audio.mjs" "$w/osage_sound_web.wasm" "$d/impact_descriptors.bin" "$w/osage_paris_passage_web.wasm" "$d" "$OSAGE_TEST_PASSAGE_REPLAY"
python3 "$r/check-passage-browser.py" "$d" "$OSAGE_TEST_PASSAGE_REPLAY"
```

On 2026-12-16 the connected manifest was
`4ff3e29eb12e30b366905ca01d863eae1188b88a575d9323bde51258dc59990e`.
The original cook reproduced `2c4c9aab…`. The SDK received 697 bytes of
passage geometry against 509 previously. An identified harness player
opened and reclosed the door. Revisions 0, 1 and 2 yielded the timber
bands, unit transmission and the timber bands again at 12.074098 m.
Both native object profiles measured 12.074094 m through the same two
portals. Only the closed profile hit the timber. The arrival ray down
to the original support measured 1.50 m.

Chromium replayed the SDK components from the in-process region.
The native audio test ran in a standalone Rust harness importing the
production contact and audio modules. The equivalent Cargo command is
above. The Node worklet and native listener each measured −6.03464 dB
closed versus open with the controlled strike. Across 153,600 stereo
frames the maximum absolute sample difference was 4.09e-9. Reclosing
reproduced the initial samples exactly on each side. This is a fixed
listener replay with a synthetic onset. It excludes device latency,
live network timing and independent acoustic field measurements.

## Moving listener and grounded footsteps

Use the connected courtyard replay above. The contact is stationary at
the authored source. A synthetic eye traverses the axial segment in 640
poses, one pose per six audio blocks. The interpolation fractions are
(draw + 12) / 651 for zero-based draws. Apply revisions 0, 1 and 2 at
draws 0, 20 and 165. The listener crosses the open door, which closes
behind it before the exit. Twenty limestone steps start 32 poses apart.
Each interval must contain audible samples. Compare all 491,520 stereo
frames over 10.24 seconds. Chromium also checks the route at every pose.
On 2026-12-16 the standalone native module harness and the Node worklet
produced identical stereo samples for all 20 intervals. Both tests round
the source, eye and relative displacement to float32 for comparison.
The browser page can supply higher precision coordinates in a live visit.

```sh
export OSAGE_TEST_COURT_WALK_PCM="$out/court-walk.f32"
export OSAGE_TEST_MOVING_PCM="$out/turn.f32"
cargo test --release -p osage-paris-native --features road-audio --bin paris mapped_arrival_replays_the_regional_leaf -- --ignored --nocapture
cargo test --release -p osage-paris-native --features road-audio --bin paris step_turn_and_translation_without_another_strike -- --nocapture
node "$r/check-road-audio.mjs" "$w/osage_sound_web.wasm" "$d/impact_descriptors.bin" "$w/osage_paris_passage_web.wasm" "$d" "$OSAGE_TEST_PASSAGE_REPLAY"
python3 "$r/check-passage-browser.py" "$d" "$OSAGE_TEST_PASSAGE_REPLAY"
python3 "$r/check-road-worklet.py"
```

The separate turn trial starts with a heel 3.43 m to the right. Move the
eye 2 cm every five blocks and turn 180 degrees at frame 2,560. Chromium
also tests a pure turn in OfflineAudioContext. The first sample above
1e-8 was at frame 480. Energy was on the right before the turn and on
the left after a single transition block. In the Node trial the original
single-source worklet and a single [tracked step](../algorithms/moving-footsteps.md)
agreed sample for sample with and without a material change. The overlap
matched the float32 sum of two independent renders exactly. The trials
use replayed poses and software audio clocks. They do not measure displayed
frame timing or a physical output device.

## Regional footfalls

The [regional contact](../algorithms/replicated-footfalls.md) trial walks
one player across two labelled rectangles. Two SDK replicas must agree
on every position, tick, sequence, speed and material. Use the same
descriptor directory and WebAssembly build as the moving listener trial.

```sh
trial=$(mktemp -d)
export OSAGE_TEST_HEEL_REPLAY="$trial/steps.json"
export OSAGE_TEST_HEEL_PCM="$trial/native.f32"
cargo test --release -p osage-paris-server --features road-animation --test impact_passage players_agree -- --nocapture
cargo test --release -p osage-paris-native --features road-audio --bin paris regional_step_replay
d=$(dirname "$(ls -t target/release/build/osage-world-paris-*/out/impact_descriptors.bin | head -1)")
r=worlds/ville-paris/visit/route
node "$r/check-road-audio.mjs" target/wasm32-unknown-unknown/release/osage_sound_web.wasm "$d/impact_descriptors.bin"
python3 "$r/check-passage-browser.py" "$d" --heels "$OSAGE_TEST_HEEL_REPLAY" "$OSAGE_TEST_HEEL_PCM"
```

Before D-273 on 2026-12-16 both replicas saw three asphalt and four paving contacts.
The previous constant paving choice would match four of those seven
positions. The new choice matched all seven. Their protobuf payloads
totalled 169 bytes before framing and repeated publication. Both
receivers skipped the first copy and received the next two. Each
played seven sounds. With independent mixer handles, a fixed listener
and a fresh mixer for each strike the maximum absolute difference over
286,720 float samples was zero. This compares software renderers and
the previous material choice. It does not measure transport latency,
hardware output or superiority over an external engine.

The Chromium run uses the second player's full welcome and 141 encoded
server messages from the same region test. It checks the remote and
local identity decisions against the same walker. Schedule the seven
contacts on one OfflineAudioContext at their received ticks. Keep the
worklet running between strikes. The diagnostic tap saw seven accepted
starts and matched both output channels over all 208,896 frames returned
in complete chunks. The seven 20,480-frame windows again matched all
286,720 native sample values exactly. This is a fixed listener with a
direct path. The browser test bypasses the live socket, page controls
and display clock. It cannot certify the 50 ms loopback target.

# Used by

[Ville-Paris](/modules/ville-paris.md) and [osage-dynamics](/modules/osage-dynamics.md).

### Impact caption and software output

Review on 2026-12-16 before adding the Q18 timing trial. The local
[footstep recorder](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-footstep-page.mjs)
uses [Web Audio output timestamps](https://www.w3.org/TR/webaudio-1.0/#dom-audiocontext-getoutputtimestamp)
to place PCM samples on the browser performance clock. Comparing with
the time of dispatch includes scheduling but cannot tell when a caption
was visible. [Chromium's Page screencast protocol](https://chromedevtools.github.io/devtools-protocol/tot/Page/#type-ScreencastFrameMetadata)
can attach a frame swap timestamp to captured pixels. It can skip frames
under load. Require a distinct blank and visible transition per strike.
Use that transition as the visual reference and keep dispatch timing
as the control. Save the captured pixels, PCM and clocks for inspection.

Replay the two recorded regional onsets at the same fixed listening
position through the browser strike bank. Compare absolute p95 skew
against 50 ms across at least 20 presentations. Also delay each side
separately by 120 ms and require the signed measurement to follow.
A software clock estimate cannot certify speaker or panel latency.
An external simultaneous light and sound recording remains the reference
for the physical loopback gate.

The pilot showed overlapping decays down to −160 dBFS. Following the
silence and separation controls in [aubio onset detection](https://aubio.org/doc/latest/onset_8h.html)
(reviewed 2026-12-16), use the first stereo peak above −65 dBFS after
50 ms below threshold. Require the same attack count at −68 and −60
dBFS. This simple detector is specific to separated isolated attacks.
It cannot distinguish a strike in a busy street mix.

The existing interactive hint left about 32–40 ms between dispatch
and the software output clock at worklet receipt in the first five
strikes, before propagation or substep delay. Compare a request for
one 128-sample quantum against the current hint using the same two
events and the same 48 kHz rate. The [Web Audio latency hint](https://www.w3.org/TR/webaudio-1.0/#dom-audiocontextoptions-latencyhint)
is discretionary. Smaller buffers can raise overhead and the risk of
underruns. Keep the existing physics, caption timing and samples fixed.

The first 128-frame repeat under load advanced only 445 ms of audio
between two commands spaced about 536 ms apart. At −68 dBFS one tail
merged into the next onset, leaving 21 detections for 22 commands.
Retain this failed pilot. Space commands by 800 ms in both arms of
the paired trial and track audio clock drift in addition to onset
skew. Also compare two quanta (256 frames) to test whether a less
frequent callback can absorb contention while meeting the same target.

Use the [solid wall export](#solid-wall-and-patrol-return) and the Wasm
and descriptor set built for [Web Audio](#web-audio). The [timing
trial](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-impact-sync.mjs)
uses a fresh headless Chromium profile per invocation. Both audio output
and GPU rendering are disabled. The baseline overrides the context hint
only. The current mode uses the shipped graph. Reanalyse any directory
with the same inputs and the final argument `analyse`.

```sh
for mode in baseline current double; do
  node worlds/ville-paris/visit/route/check-impact-sync.mjs target/paris-audio.protoset "$OUT/wall.json" "$OUT/sync-$mode" "$mode"
done
```

The SDK reader extracts 3/2/169/6 and 3/2/238/7 once. Present them in
alternation ten times, then run the delayed-picture and delayed-sound
controls. Use a listener at (4, 1.65, 6) m with zero yaw and a dry path.
Clear the caption between trials. Keep the impact bank running across
events. The trial uses the route's actual caption element, CSS rules,
cue handler and audio facade in an isolated viewport. A transition from
black to over 100 bright glyph pixels identifies the first captured
caption frame. Use the timestamp on that frame, independent of the DOM
write. Subtract the frame time from the output estimate for the detected
stereo onset. Positive values mean late audio.

Each capture.json retains timestamped PNG frames, consecutive 2,048-frame
stereo float32 blocks, output anchors, commands and worklet receipts.
The timing.json summary reports nearest-rank percentiles in milliseconds,
except baseLatency and the numeric hint in seconds. Drift compares elapsed
command time with the audio sample count between first and last worklet
receipts. That includes dispatch jitter. A gap in PCM, a missing transition
or an inconsistent control invalidates the run. Only current mode enforces
the 50 ms software target.

Chromium 155.0.8059.84 on 2026-12-16, two completed runs per hint.
Each run had 20 ordinary strikes and two separate controls. One
256-frame run was interrupted by a clock discontinuity and repeated.
The trial rejects elapsed command spans outside 16–25 seconds or a
clock difference above 5% of that span. These are capture integrity
checks, not a guarantee of glitch-free audio.

| Requested hint | Reported base latency | Absolute caption skew p95 | Command to output p95 | Clock drift over about 17 s |
| --- | ---: | ---: | ---: | ---: |
| Interactive | 10.02 ms | 61.3 / 59.7 ms | 69.5 / 66.9 ms | 85.1 / −1.3 ms |
| 128 frames | 2.67 ms | 32.6 / 33.5 ms | 41.4 / 39.0 ms | 150.5 / 50.1 ms |
| 256 frames | 10.02 ms | 64.7 / 57.3 ms | 69.8 / 67.3 ms | 8.3 / 9.4 ms |

At 128 frames the two delayed-picture controls shifted skew by −118.8
and −118.8 ms relative to the median for the same strike. The delayed
audio shifted it by +107.9 and +122.5 ms. Changing the detector threshold
across the specified range moved the measured onset by at most 0.375 ms.
The lower latency request met the software skew target but showed more
clock drift in these runs. Host load varied. The trial does not measure
the rate of hardware underruns, live delivery, visible bonnet motion or
the physical speaker-to-screen offset.

### Regional step captions and software output

Review on 2026-12-16. Reuse the [impact timing trial](#impact-caption-and-software-output)
and its Web Audio and Chromium clock references for isolated remote
heels. The [continuous mixer comparison](#regional-footfalls) checks
waveforms but runs offline. Keep the impact trial's independent pixel
transitions, three detection thresholds and signed 120 ms controls.
Compare the interactive hint and the shipped hint with the same regional
decoded steps repeated three times. Test for absolute p95 skew at or
below 50 ms across all ordinary steps and report each surface separately.
Use the same fixed listener and 800 ms spacing as the impact fixture.
This changes cadence to isolate attacks. It cannot certify network,
display scanout or loudspeaker delay.

The unchanged impact detector rejected both first captures. It found
46 attacks for 23 commands. At walking speed the [voice](https://github.com/smichea/osage/blob/main/crates/osage-sound-voices/src/ambient.rs)
schedules two contacts with a 100–150 ms roll. Keep the 50 ms silence
criterion and require both contacts for every command at every detector
threshold. Allow 2 ms on either side for threshold crossing. Compare
only the heel with the caption and reject missing or extra contacts.

After the [region trial](#regional-footfalls), run the arms separately
and repeat them in reverse order. Chromium must have software audio
available. Output and GPU devices remain disabled.

```sh
for arm in 1-baseline 1-current 2-current 2-baseline; do
  node "$r/check-impact-sync.mjs" --footfalls "$OSAGE_TEST_HEEL_REPLAY" "$trial/$arm" "${arm#*-}"
done
```

Chromium 155.0.8059.84 on 2026-12-16 before D-273. Each cell reports the two
absolute skew p95 measurements in milliseconds. Use the nearest rank,
so each surface's p95 here is its maximum.

| Hint | All 21 steps | Asphalt (9) | Paving (12) |
| --- | ---: | ---: | ---: |
| Interactive | 54.0 / 57.1 | 54.7 / 59.4 | 53.4 / 55.5 |
| Shipped 128 frames | 27.7 / 27.5 | 27.9 / 28.6 | 25.1 / 24.7 |

The two shipped runs showed 7.6 and 2.4 ms of clock drift over about
18 seconds. The late-picture controls shifted skew by −118.8 and
−121.6 ms. Late sound shifted it by +119.7 and +120.1 ms. The roll
took 116.0–144.3 ms at −65 dBFS. Silencing the first sole in a copy
of the capture failed the detector with 45 of 46 attacks. These
measurements use the existing production hint and an isolated caption.
They leave visible shoe motion and simultaneous hardware capture open.

### Skinned player landings

After D-273 the same 130-tick fixture produces eight heel events, three
on asphalt and five on paving. The second player received 142 encoded
messages totalling 28,151 bytes, up from 141 and 28,060 bytes. The
eight distinct Footfall payloads occupy 194 bytes. The Chromium worklet
matched all 327,680 native sample values. The silent tap matched 206,848
complete stereo frames. The first run ended 64 samples early on the
last channel pair because the odd final tick lay between two render
quanta. Round the end of the offline render up to a quantum and require
the whole comparison window to fit after each actual worklet receipt.

Use the SDK feed and native PCM from [regional footfalls](#regional-footfalls)
and a mapped Grenelle manifest containing the district walkers.

```sh
node "$r/check-player-landing.mjs" "$OSAGE_TEST_PASSAGE_MANIFEST" "$OSAGE_TEST_HEEL_REPLAY" "$OSAGE_TEST_HEEL_PCM"
node "$r/check-passer-scope.mjs"
node "$r/check-passer-detail.mjs" "$OSAGE_TEST_PASSAGE_MANIFEST"
```

Rotate the straight line of travel to align with the actor's forward
axis. Replay each authoritative position at its own tick, including
snapshot refreshes. Use the production Three.js district mixer and
both skinned bodies at full detail. Compare the old appearance phase
and the [regional phase](../algorithms/replicated-footfalls.md) on the
same poses. Select vertices with over half their weight on a foot and
its ball joint. After a rise above 40 mm detect the first sample at or
below 20 mm above the floor. Follow that lowest vertex for ten ticks
and report horizontal displacement. Compare each PCM onset above
−65 dBFS to the nearest landing on the common simulation clock.
Require exactly one alternating landing per strike in order within
50 ms and no increase in p95 displacement for either body.

| Look | Landings before / after | Absolute p95 before / after | Displacement p95 before / after |
| --- | ---: | ---: | ---: |
| 0 | 9 / 8 | 74.5 / 31.7 ms | 37.5 / 9.9 mm |
| 6 | 9 / 8 | 165.0 / 31.7 ms | 3.6 / 2.6 mm |

The 0.950 phase pilot increased displacement on look 6 to 8.5 mm.
The selected 0.946 phase was calibrated on these same two bodies.
The bound is specific to straight walking at 1.4 m/s, sampled at
30 Hz. It does not cover turns, running, a moving listener, native
animation or physical display timing. Separately, repeating the caption
trial with 24 ordinary steps per arm gave p95 56.6 / 56.2 ms interactive
and 28.5 / 26.8 ms shipped. Shipped clock drift varied from 4.2 to
100.6 ms over 20.3 seconds.

### Running contacts

Reuse the [shoe replay](#skinned-player-landings) with the second
player's actual feed at 4 m/s. Set the following variables after the
walking trial. The native test reads the same input format for both.

```sh
export OSAGE_TEST_RUN_REPLAY="$trial/run.json"
cargo test --release -p osage-paris-server --features road-animation --test impact_passage players_agree_on_running
export OSAGE_TEST_HEEL_REPLAY="$OSAGE_TEST_RUN_REPLAY"
export OSAGE_TEST_HEEL_PCM="$trial/run.f32"
cargo test --release -p osage-paris-native --features road-audio --bin paris regional_step_replay
node "$r/check-player-landing.mjs" "$OSAGE_TEST_PASSAGE_MANIFEST" "$OSAGE_TEST_HEEL_REPLAY" "$OSAGE_TEST_HEEL_PCM"
python3 "$r/check-passage-browser.py" "$d" --heels "$OSAGE_TEST_HEEL_REPLAY" "$OSAGE_TEST_HEEL_PCM"
```

On 2026-12-16 the 130-tick fixture yielded ten strikes with four
asphalt contacts followed by six paving contacts. The table compares
the previous free-running mixer to the [regional phase](../algorithms/replicated-footfalls.md)
against these same ten audio events. The previous cadence of 0.75 m
is not used for either soundtrack. Track the touchdown vertex for four
ticks during the shorter support interval. Measure peak 3D speed at the
ball joint when the shoe rises over 40 mm, dividing by the actual gap
between samples. The test allows a 10% increase in this sampled peak.

| Look | Landings | Absolute p95 (ms) | Displacement p95 (mm) | Peak swing (m/s) |
| --- | ---: | ---: | ---: | ---: |
| 0 | 6 → 10 | 342.3 → 27.5 | 29.7 → 9.7 | 10.58 → 10.44 |
| 6 | 6 → 10 | 286.4 → 31.6 | 18.7 → 15.6 | 10.51 → 10.44 |

The isolated 20,480-frame reference windows overlap at this cadence.
Sum all 409,600 reference values on the worklet receipt clock and
compare the entire output including silence. The 144-message replay
matched 220,544 mixed stereo frames exactly. The diagnostic tap
matched the first 219,136 frames in complete chunks. This comparison
uses a direct path and a stationary listener. It does not assess turns,
pace-switch blending, actual display frames or physical loopback.

### Changes of pace

Use the [same two players](#regional-footfalls) and the [skinned shoe
test](#skinned-player-landings). The new fixture runs between movement
ticks 18–41 and 66–95, walking otherwise. Replay the received positions
at 30, 60 and 120 draws per second. Between receipts hold the root
at its last position. Compare two clones of each body. Both use the
regional phase. Only the candidate evaluates the outgoing action too.

```sh
export OSAGE_TEST_MIXED_REPLAY="$trial/pace.json"
cargo test --release -p osage-paris-server --features road-animation --test impact_passage players_agree_across_four
export OSAGE_TEST_HEEL_REPLAY="$OSAGE_TEST_MIXED_REPLAY"
export OSAGE_TEST_HEEL_PCM="$trial/pace.f32"
cargo test --release -p osage-paris-native --features road-audio --bin paris regional_step_replay
for hz in 30 60 120; do
  node "$r/check-player-landing.mjs" "$OSAGE_TEST_PASSAGE_MANIFEST" "$OSAGE_TEST_HEEL_REPLAY" "$OSAGE_TEST_HEEL_PCM" "$hz"
done
python3 "$r/check-passage-browser.py" "$d" --heels "$OSAGE_TEST_HEEL_REPLAY" "$OSAGE_TEST_HEEL_PCM"
```

On 2026-12-16 the hard switch produced a tenth landing at tick 49
without a sound. Nearest-event p95 alone missed it. Trial fades of
60, 80 and 100 ms also left an extra contact at 30 Hz. The 120,
140, 160 and 200 ms trials produced nine. Of those, 200 ms gave
the smallest worst displacement four ticks after touchdown on the
two calibration bodies. This endpoint can include lift-off.

| Draw rate | Look 0 displacement p95 | Look 6 displacement p95 | Worst forefoot speed near switches, hard → blended |
| --- | ---: | ---: | ---: |
| 30 Hz | 26.5 mm | 19.4 mm | 16.3 → 13.8 m/s |
| 60 Hz | 32.2 mm | 41.1 mm | 32.6 → 26.5 m/s |
| 120 Hz | 49.2 mm | 55.8 mm | 65.3 → 51.8 m/s |

The candidate matched each of nine audio events with the correct foot
at all three rates. Absolute p95 was 31.2 ms on the replay clock.
Each of the four six-tick windows had lower peak forefoot speed.
The rising peaks reflect held network poses followed by jumps. These
are finite differences over rendered samples, not physical speeds.
The test caps displacement at 60 mm, checks interrupted transitions
and requires at most two actions, returning to one after the fade.
The independent Chromium worklet replay of 143 messages agreed with
the native sum over 215,680 stereo frames. The test does not measure
the screen, loudspeakers or turns.

### Between player updates

Replay the [mixed trial](#changes-of-pace) with both mixers blending.
The control holds the last accepted pose. The candidate uses the
[short projection](../algorithms/replicated-footfalls.md) between
updates. Use the same input paths and capture as the mixed trial.

```sh
for hz in 30 60 120; do
  node "$r/check-player-landing.mjs" "$OSAGE_TEST_PASSAGE_MANIFEST" "$OSAGE_TEST_MIXED_REPLAY" "$trial/pace.f32" "$hz" --project
done
node "$r/check-passer-scope.mjs"
```

Compare the drawn root to a straight line interpolated offline between
adjacent accepted transforms. This reference knows the next pose.
Count intervals after movement starts with under 0.1 mm travel. Require
at least 75% fewer held intervals and at least 40% lower peak sampled
speed and p95 error. Verify exact agreement on receipt, unmodified
SDK coordinates, bounded lead, stops, gaps, re-entry and unchanged
contact count. The first pilot projected even at walking contact.
That reduced holds but increased shoe displacement to 141 mm at
120 Hz during acceleration. Shortening the blend alone failed to
retain the displacement bound across rates. Keep the 200 ms blend.

| Rate | Held intervals, control → candidate | Peak draw speed (m/s) | Root error p95 (mm) |
| --- | ---: | ---: | ---: |
| 30 Hz | 9 → 0 of 124 | 8 → 4 | 46.7 → 0 |
| 60 Hz | 133 → 22 of 248 | 16 → 8 | 70 → 23.3 |
| 120 Hz | 381 → 66 of 496 | 32 → 16 | 100 → 35 |

On 2026-12-16 all nine contacts matched their alternating shoes on
both bodies at each rate. Absolute audio skew p95 remained 31.2 ms
on the common clock. The largest displacement four ticks after
touchdown was 55.8 mm. Held samples and abrupt corrections remain.
The test uses the original irregular tick gaps with ideal receipt
timing. It does not measure live network jitter, collisions or turns.

### Lateral player travel

Use the same recording and PCM as the preceding trial. Preserve the actual
packet position and quaternion in both arms. Enable projection and blending
in both, disabling only [stride steering](../algorithms/stride-heading.md)
on the control. Measure the same shoe vertex four ticks after touchdown.

```sh
for hz in 30 60 120; do
  node "$r/check-player-landing.mjs" "$OSAGE_TEST_PASSAGE_MANIFEST" "$OSAGE_TEST_MIXED_REPLAY" "$trial/pace.f32" "$hz" --lateral
done
```

On 2026-12-16 the worst p95 across two bodies changed as follows.

| Hz | Shoe displacement (mm) | Peak swing speed (m/s) |
| --- | ---: | ---: |
| 30 | 771.4 → 26.5 | 8.88 → 11.56 |
| 60 | 761.6 → 38.9 | 12.59 → 18.15 |
| 120 | 761.6 → 55.8 | 25.18 → 36.30 |

Nine matched contacts per body, 31.2 ms p95 absolute skew on the shared
clock, identical root positions and upper chest angle differences below
0.00001 rad. Peak swing speed rose to the forward replay level. This remains
a source of abrupt motion. The synthetic turn checks exercise a rotated
parent, opposite and diagonal travel, backward fallback, idle and restoration
without mixer writes. They check angles only. Shoe displacement during
turns and physical output latency remain unmeasured.

### Steady running gaps

Repeat the lateral recording with steering enabled on both bodies in
each pair. Disable the [steady velocity extension](../algorithms/replicated-footfalls.md#stable-running-gaps)
only for the D-277 control. Earlier modes retain the one-tick projection
for reproducibility.

```sh
for hz in 30 60 120; do
  node "$r/check-player-landing.mjs" "$OSAGE_TEST_PASSAGE_MANIFEST" "$OSAGE_TEST_MIXED_REPLAY" "$trial/pace.f32" "$hz" --steady
done
node "$r/check-passer-scope.mjs"
```

On 2026-12-16 both models gave the following results. Held intervals
use the same 0.1 mm threshold as the original projection trial.

| Hz | Peak swing speed (m/s) | Held intervals | Root error p95 (mm) |
| --- | ---: | ---: | ---: |
| 30 | 11.56 → 11.56 | 0 → 0 | 0 → 0 |
| 60 | 18.15 → 12.77 | 22 → 13 | 23.3 → 23.3 |
| 120 | 36.30 → 19.37 | 66 → 49 | 35 → 35 |

A two-tick pilot allowing 26.7 cm of lead outside the last two ticks
reduced the 120 Hz peak to 27.35 m/s. A 50 ms cap matched that peak.
The remaining jump at tick 44 came after holding the full interval
before the heel. Allowing partial travel to phase 0.48 within each
half cycle brought it down further. All nine landings kept their feet
and draw times. The worst displacement remained 55.8 mm and absolute
audio skew p95 was 31.2 ms on the shared clock. Peak root speed still
reached 16 m/s at 120 Hz. The stop test measures 20 cm of possible
overshoot at 4 m/s, up from 13.3 cm, corrected upon receipt.
Reversal, silence, restart and both half-cycle limits are checked
separately. Live jitter and device output timing remain open.

### One bonnet strike on a shared recording clock

Review on 2026-12-16 before the Q18 recording. The [software timing
trial](#impact-caption-and-software-output) observes a caption and a
live worklet. It cannot locate visible contact between a shoe and
the car. The [wall replay](#solid-wall-and-patrol-return) records the
regional actor at 30 Hz without the car. For the offline recording use
the existing 60 Hz chassis and pose pair and the 480 Hz solver witness.
[FFmpeg image sequences](https://ffmpeg.org/ffmpeg-formats.html#image2-1)
can assign an explicit frame rate. [ffprobe](https://ffmpeg.org/ffprobe.html)
can check the encoded frame times. Generate the source PCM from the
same witness and count 800 samples per chassis interval at 48 kHz.
Use the renderer's actual model with no network smoothing in this
offline reference. Require one loaded contact episode on the front
top face, a single attack, and onset within one display interval of
the first post-contact pose. Compare the encoded track to the source
and report any gap between the skin and the contact proxy. This tests
a common clock offline. It cannot establish real-time loopback latency.

Use the installed human assets and the populated dry deck manifest from
the [browser recovery trial](../modules/grenelle-recovery-view.md#reuse).
The [recording test](https://github.com/smichea/osage/blob/main/worlds/paris/world/tests/road_impact/clip.rs)
starts a 0.25 s walk sample above a stationary suspended chassis. The
first positive-X traversal put a forearm inside the decorative cabin.
Adding 0.4 m/s in Z still failed the clearance check. The recorded
negative-X traversal keeps the actor in front of the cabin. The cabin
has no collision volume in this solver. Other directions remain exposed
to that mismatch.

```sh
OSAGE_BONNET_VIEW="$OUT/bonnet" cargo test --release -p osage-world-paris --features road-animation --test road_impact single_bonnet_recording -- --ignored --nocapture
node worlds/ville-paris/visit/route/check-bonnet-view.mjs "$MANIFEST" "$OUT/bonnet" --straight
```

The [software renderer](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-bonnet-view.mjs)
uses the visit car and dressed district walker. It writes the image
sequence, bonnet.mp4 and receipt.json beside the solver trace and mono
source. Each numbered image uses the solved transforms for that sample.
The test projects visible skinned mesh vertices into chassis coordinates.
Measure vertical separation over the clipped front face, accepting the
first approach within 1 cm. Also measure vertex depth against all planes
of the chassis and clearance from the cabin. These are sampled vertex
checks. They cannot certify continuous triangle separation.

On 2026-12-16 two exports produced identical transforms and source samples.
One loaded episode began at 393.75 ms. The left foot closed at 5.632 m/s.
The 768 × 432 SwiftShader recording contains 120 frames at 60 Hz and
96,000 mono samples at 48 kHz. The first decoded magnitude above 1e-7
was sample 18,901, one sample after the solver onset. This precedes
frame 24 by 6.23 ms. The smallest gap went from +34.0 mm at frame 23
to −16.5 mm at frame 24. Minimum cabin clearance was 177 mm for the
mesh and 199 mm for the capsules.

The timing test passes with a visual defect. Among vertices referenced
by the draw range, the deepest at frame 35 is SuperHero_Male vertex
5519, weighted to the right middle finger. It is 88.0 mm below the
bonnet. Transform both right hand capsule endpoints into chassis space
and subtract the 41 mm radius and 320 mm top height from the smaller Y
(372.2 mm). The capsule still clears the surface by 11.2 mm. The hand
proxy misses the extended finger. Keep this failure visible when
comparing hand shapes, and recheck initial contact timing and impulse.

### Hand reach in the shared profile

Review on 2026-12-16. [Rapier's collider guide](https://rapier.rs/docs/user_guides/rust/colliders/)
documents axis-aligned local capsules, convex hulls and multiple colliders
on one body. A separate hull for the fingers can represent the taper
better but needs matching geometry in the patrol sweep, recovery checks
and streamed actors. A capsule fitted between two anatomical landmarks
keeps one shape per part and matches the existing sweep exactly. Part::between
takes the outer ends and subtracts the cap radius from each end internally.
The strongest directly comparable baseline here is the existing 15-part
Paris solve with a 41 mm radius, wrist at |X| = 706 mm and tip at 830 mm.
No comparison of accuracy against a full articulated hand is available.

The installed male bind mesh reaches (±929.43, 1453.31, −48.78) mm.
The female bind mesh reaches (±834.43, 1420.94, −45.75) mm. Test a
rounded male landmark on the canonical male rig. Aim to halve the
88 mm maximum sampled intrusion over the same 120 frames with no
change of first loaded tick, substep or part. Record impulse and other
contacts, run both skins and check for early contact on the shorter
body. Keep the rig and browser landmarks in sync.

The 930 mm pilot disturbed the two server visits. Keep the candidate
isolated from the live profile during comparison. The solver trace must
supply the bind centres and rotations for its own hand shapes. Apply
those reference frames only in the isolated replay page before creating
the skeleton. Compare both variants to the same contact witness and
retain the original moving-support and face-down tests.

The recording test now exports the control and a second run under
extended/. It asserts identical first loaded tick, substep and part.
The isolated browser reads the two bind frames from their respective
traces. After running the control recording command above, compare
the recorded male meshes and inspect the second body separately.

```sh
renderer=worlds/ville-paris/visit/route/check-bonnet-view.mjs
dir="$OUT/bonnet"
node "$renderer" "$MANIFEST" "$dir/extended" 0 "$dir" --straight
for trial in "$dir" "$dir/extended"; do
  mkdir -p "$trial/female"
  cp "$trial/trace.json" "$trial/source.f32" "$trial/female/"
  node "$renderer" "$MANIFEST" "$trial/female" 1 --straight
done
```

The optional final argument names the control directory. The comparison
requires the same body, solver time and first visible approach, and at
least a 50% reduction in maximum sampled depth. The secondary body uses
the same physical poses. Its shorter reach makes an early visible stop
plausible. For each frame, rightTip is the lowest gap above the bonnet
among vertices with more than half of their weight on middle_04_leaf_r.
A missing sample means the tip was outside the measured region.

The first trial of the extended profile across 100 drops at each speed
had maximum capsule depths of 13.40 mm stationary and 16.09 mm moving.
The offset animated fall ended face up. The laterally drifting body
rolled off the moving car. In the server tests, the wall trial lost the
vehicle from the observer's interest area before resumption at tick 340.
The stopped-car trial published a new physical root after resumption.
These failures prevent enabling the extended profile for visits.

Paired SwiftShader runs on 2026-12-16, 120 samples per recording.
The underlying export reproduced each pilot's poses and PCM exactly.
Both solves recorded one episode, left foot at tick 54 substep 5.
The first normal impulse changed from 10.4653 to 10.4319 N s.
All four recordings had first approach at frame 24 and decoded onset
6.23 ms before that frame.

| Body and hand | Maximum mesh depth (mm) | Frame and dominant bone | Minimum right middle fingertip gap (mm) |
| --- | ---: | --- | ---: |
| Male, control | 87.98 | 35 middle_04_leaf_r | −87.98 |
| Male, extended | 27.52 | 72 thumb_04_leaf_r | 16.38 |
| Female, control | 32.99 | 67 pelvis | 5.22 |
| Female, extended | 25.61 | 27 ball_r | 24.43 |

The male trial reduced peak depth by 68.7%. The secondary mesh reduced
it by 22.4% and missed the half-depth target. The larger fingertip gap
indicates a risk of visible separation. These minima can occur at
different times and do not establish which finger supported the load.
The control profile passed all six server tests again. The visit keeps
its original hand geometry. No external accuracy advantage was measured.

### Preserve authored finger rotations on physical walkers

Review on 2026-12-16. [GraspIt! eigengrasp planning](https://www.cs.columbia.edu/~cmatei/graspit/html-manual/graspit-manual_12.html)
searches hand postures in a reduced space. [MoveIt Grasps](https://moveit.picknik.ai/main/doc/examples/moveit_grasps/moveit_grasps_tutorial.html)
filters candidate grasps for collisions and reachability. Both can take
object geometry into account. A fall supplies no grasp goal, and a
client can have a detailed actor without a current vehicle pose.
The installed CC0 UAL1 walk, idle and jog clips already flex the
finger joints. The current display discards those local rotations on
a detailed packet and extends the fingers again. Test retaining the
animated rotations of unmapped finger descendants only, keeping bind
translations, all solved bones and the raw replica decoder unchanged.

Compare the exact same solver files against the straight fingers and
the strongest male pilot (27.52 mm peak with extended hand capsules).
Target at least half the control male intrusion, no increase on the
female mesh, unchanged first visible contact and no change in server
trajectories. Recheck restoration and coarse detail. Report the gap
to the pilot and any clearance cost. This is a display correction.
It cannot generate finger impulses or guarantee surface contact.

Use the canonical solver export from the first recording command. The
straight control restores the original finger rotations captured before
the first gait update. Both sides use the same car, skin, frame times
and PCM. The renderer rejects a different frame array on the animated
side. Compare the peak depth of all vertices and the subset influenced
by at least one bone below a palm with nonzero weight.

```sh
renderer=worlds/ville-paris/visit/route/check-bonnet-view.mjs
for body in 0 1; do
  for mode in straight animated; do
    dest="$OUT/$mode$body"
    mkdir -p "$dest"
    cp "$OUT/bonnet/trace.json" "$OUT/bonnet/source.f32" "$dest/"
  done
  node "$renderer" "$MANIFEST" "$OUT/straight$body" "$body" --straight
  node "$renderer" "$MANIFEST" "$OUT/animated$body" "$body" "$OUT/straight$body"
done
```

On 2026-12-16, each row covers 120 software-rendered frames.
Positive tip gaps indicate separation over the bonnet footprint.

| Body and pose | Maximum finger depth (mm) | Maximum whole mesh depth (mm) | Minimum right middle fingertip gap (mm) |
| --- | ---: | ---: | ---: |
| Male, straight | 87.98 | 87.98 | −87.98 |
| Male, animated | 2.43 | 36.31 | 56.43 |
| Female, straight | 0 | 32.99 | 5.22 |
| Female, animated | 0 | 32.99 | 59.56 |

Finger depth fell by 97.2% on the male mesh. Whole mesh depth fell by
58.7% there, with the largest remaining overlap at the left calf in
frame 69. The female peak remained at the pelvis in frame 67. The
extended-capsule pilot still had smaller whole-mesh peaks by 8.79 mm
and 7.38 mm respectively. The curled fingertips have larger gaps.
Neither the middle fingertip nor the knuckles are independent contact
sensors. All four recordings retained first approach in frame 24 and
decoded onset 6.23 ms before it.

The six regional replica tests passed and the wall trace matched the
pre-change export byte for byte. The browser restored the synthetic
finger animation after every complete and held pose. The two native
body bindings each replayed 72 fresh recovery poses and three held
poses. The live display now preserves the local finger rotations.
The solver still represents each hand with the original capsule.

## Recovery wall CPU trial

Use the [retained contact object](grenelle-road-braking.md#building-surfaces)
on Linux. The [paired trial](https://github.com/smichea/osage/blob/main/worlds/paris/world/src/road_vehicle/impact/recovery/timing.rs)
uses the same 121 frames from a face-up rise on a level test pavement
for all three paths. The Grenelle case loads all 34 original building
meshes around the test location. The other cases use two parallel strips
10 cm apart with 4 m openings. In the last case two triangles close the
first opening on the path of the head. All timed calls assert the expected
clearance decision.

```sh
export OSAGE_BUILDING_CONTACT=bench/out/agent-roadmap/grenelle-road-vehicle/store/objects/70e0bdf72ef1fac7fb2a3a2837a25107b637558c2840bc02d88b0154115ffef2.json
cargo test --release --offline -p osage-world-paris --features road-animation --lib recovery_wall_cpu -- --ignored --nocapture --test-threads=1
```

Measure thread CPU time for the fixed-wall check including construction
of any rise bounds. Exclude the contact solve, clip creation, standing
test and reservation. Warm each path with 16 calls. Cycle through all
six orders seven times. Report the median and nearest-rank p95 of 42
batch means, each over 16 calls. Individual frame latency and end-to-end
recovery time require separate measurements.

On 2026-12-16 with an Intel Core i5-1335U and rustc 1.99.0 release,
each entry below gives median / p95 in microseconds.

| Case | Interval only | Whole rise (D-289) | Triangle hierarchy (D-290) |
| --- | ---: | ---: | ---: |
| Grenelle | 948.6 / 1148.8 | 27.5 / 28.8 | 27.5 / 28.4 |
| Two openings | 4963.1 / 5048.7 | 4985.2 / 5092.8 | 24.3 / 25.4 |
| First blocked | 178.5 / 184.9 | 204.5 / 208.9 | 203.8 / 212.4 |

Only the open strips show a large additional gain over D-289.
The blocked path still pays about 25 µs more than the interval method
at the median. All three methods agreed on all decisions.

## Ground transfer trial, 2026-12-17

The [grounded rise](../algorithms/grounded-rise.md) locks the foot
centres in the last 36 frames. It does not measure the preceding
transfer. Use [the observational floor rise study](https://www.mdpi.com/1660-4601/20/4/3507)
to distinguish the initial transition, supported intermediate pose
and final extension. Participants used several strategies. Do not
transfer the timing of an older cohort to this generic rig or claim
that contact implies load. Compare the current three-target motion
with [Kovar, Schreiner and Gleicher](https://pages.cs.wisc.edu/~kovar/footskateCleanup.pdf)
on explicit plant constraints and blending outside their intervals.
Use the solved pose, fixed-length Quaternius chains and existing
car, drop and wall trials. Record hand and foot capsule contacts
within 5 mm of the horizontal plane, horizontal motion between
consecutive contact centres and the largest pelvis descent from a
previous peak. Distinguish rolling from a stationary planted centre.
Aim to halve pre-extension foot travel on the two horizontal drops
without increasing pelvis descent or peak root step past 5 cm.
Keep all anchor, wall, reservation and release checks.

### Landing selection before integration

The initial horizontal drops travelled 754 / 771 mm on the back
and 227 / 910 mm on the belly with foot centres in contact. Pelvis
descent reached 75 and 146 mm. In a separate replay of the three
solved orientations, earlier flexion and locking the feet to the old
destination moved the seated pelvis backwards by 0.85 m. Reject this
transfer of sliding. Try the horizontal foot midpoint of the tucked
pose as a first reservation, bounded by the existing 0.6 m search.
Retain the previous candidates on rejection. Require under 5 mm of
pelvis travel during seated floor contact on the unobstructed back
drop and both feet locked horizontally from tick 48. Check the
original settled root independently of the new destination in the
head obstruction test. Preserve the zero-reservation obstacle guard.

### Ground transfer results

On 2026-12-17 the same release drop and offset car tests gave the
following distances in millimetres. Each pair is left / right foot
centre travel during consecutive contacts through tick 84.

| Start | Original | Tucked | Pelvis descent before → after | Peak pelvis step before → after |
| --- | ---: | ---: | ---: | ---: |
| Back | 754 / 771 | <1 / <1 | 75 → 0 | 24 → 24 |
| Belly | 227 / 910 | 19 / 16 | 146 → 54 | 25 → 31 |
| Offset car | 1011 / 213 | 295 / 5 | 146 → 54 | 28 → 31 |

The seated back travelled 0.92 mm. An early shift to a fallback
destination allowed two offers under the head obstruction. Holding
the settled horizontal root through tick 48 restored zero offers.
All eight recovery tests and seven replica tests passed. The wall
detour took 82 ticks instead of 90. The destination also changed.
Each hand touched for only two samples on each horizontal drop.
Shorter contact intervals reduce measured travel, and foot rotation
can move the centre without sliding. These trials establish neither
support forces nor superiority over published animation methods.

The 75-frame wall replay held three frames in each version. Across
1,080 decoded body checks the minimum wall gap fell from 86.0 to
48.8 mm. Both SwiftShader camera variants passed the visibility checks.

### Prone hand trial, 2026-12-17

Compare D-324's two contact samples per hand against a fixed hand
capsule endpoint during the initial push. Reuse the plant and blend
comparison above and the analytic two-link reach in the open
[Osage kart driver](../modules/kart-model.md). Its elbow pole follows
the seated rest pose. On the floor an outward and rearward pole should
leave room beside the chest. Treat the hand and forearm as one link
to preserve wrist alignment. Measure reachable frames before choosing
the interval. Seek ten consecutive bilateral contacts with less than
1 mm endpoint drift in both prone trials. Keep the existing pelvis,
foot, anchor and collision bounds. Measure centre travel separately.

The shoulder on the horizontal and offset drops reached 30 and 53 cm
above ground around ticks 12 and 24. A first blend of joint rotations
slid one hand centre by 331 mm. Preserving target height throughout
the blend reduced this travel. A fixed backward arc then failed the
walking skeleton trial. On the recorded solved pose the root dropped
102 mm at tick 8 as a folded arm crossed under the shoulder. Keep the
5 cm rejection. Bias the approach towards the current hand offset
along the heading instead. In the isolated replay of that start the
peak root step fell to 31.5 mm. The right tip reached its target at
tick 17, two ticks later than on the two original starts.

In release mode with road-animation, the horizontal belly and offset
car drops each recorded 13 contacts per hand through tick 84. On both,
the distal cap centres stayed within 0.1 mm of the target height
throughout ticks 15–24. Peak 3D drift from tick 15 was 0.0005 mm and
0.0004 mm respectively. Total horizontal centre travel on consecutive
contacts was 14.7 / 14.7 mm and 10.7 / 16.2 mm. These distances include
rotation and the entry and exit. The back remained at two contacts
per hand. Foot travel and peak pelvis steps matched D-324. The separate
66-bone walking test recovered with peak centre error 0.00471 mm.
The two arms cost at most 78 extra reach solves per candidate.
The close view shows curled fingers and a rapid release. The wall
fixture lands on the back and cannot validate the new arm motion.

Reproduce from the repository root with the registered local assets.

```sh
cargo test --release -p osage-world-paris --features road-animation --test road_impact -- --include-ignored --nocapture
```

### Arm continuity check before integration

Stress the transition with synthetic starts. For each pair of the
three prone starts, remove heading, slerp each body rotation in 100
intervals including both endpoints, rebuild anchored centres and put
the lowest capsule on the plane. An initial run reusing a fixed 13 cm
pelvis height put limbs below ground and was discarded. With corrected
height, 99 of 303 starts had an arm centre step above 10 cm between
ticks 1 and 40, up to 382 mm. D-324 peaked at 33 mm. The three
recorded drops stayed below 10 cm. A changing reach bearing near
vertical or elbow twist branch can move the limb abruptly. Compare
against D-324 as a whole-clip fallback, including frame zero. Aim for
no steps above 10 cm in this sweep, keeping the three measured starts.
These interpolations are synthetic and may violate anatomical limits.

Checking all six arm centres from tick zero through tick 40 kept the
new path for 204 starts including the three recorded endpoints and
selected D-324 for 99. Peak arm centre step was 98.4 mm across the
303 trials. This still exceeds D-324's 32.8 mm peak. The 10 cm limit
is an engineering guard against abrupt motion, with no claim about
human speed. The denominator includes repeated endpoints, and 204
counts paths selected, not successful bilateral contacts. These figures
come from a local isolated replay. The checked-in integration trials
cover the recorded starts and do not exhaust the interpolation sweep.

### Prone skin clearance trial, 2026-12-17

Revisit the [bonnet finger comparison](#preserve-authored-finger-rotations-on-physical-walkers).
It favoured the authored gait over straight fingers near a vehicle.
D-325 now supplies a different constraint on the level road. The
distal capsule touches the floor, but the mesh extends beyond it.
Use the same indexed skin measurement on the two installed Quaternius
bodies, with the same solved transforms on both sides. Compare animated
curl with the local bind pose on ticks 15–24 for the horizontal and
offset prone drops. Measure minimum height per hand and identify the
lowest joint. Prefer the pose with less penetration. Aim for less
than 5 mm of intrusion without lifting the whole hand more than 5 mm.
Preserve the mapped hand transform and the existing vehicle behaviour.
Inspect the entry and release too. There is no transmitted finger
target or force, so these are visual criteria on the flat fixture.

The checked-in male wrist is at 706.5 mm from the centreline at
bind and the female wrist at 641.1 mm. Measure indexed vertices with
their greatest weight on the palm or a descendant. With identical
transforms during the plant, the male minimum was −19.2 mm with the
gait and −93.7 mm at bind. On the female model the gap reached 75 mm
with the gait and the bind minimum was −8.5 mm. In an isolated sweep
of local spherical interpolation with fractions 0, .25, .5, .75, .9,
.95 and 1, three quarters reduced the female range to −4.0 through
+5.4 mm. Every tested opening worsened the male result.

Try three quarters on the shorter reach only, fading in and out
around the plant with the replicated prone phase. Bound the
correction by the wrist reach deficit against the human rig. Compare
with the unmodified gait on the same detailed and held poses. Reject
any regression in the worst entry or exit penetration. Check the
back, free motion and restored gait as controls.

### Prone skin results

On the shorter rig, .75 left up to 5.4 mm of separation. At .755
the uncompressed poses met the 5 mm target but millimetre rounding
left 5.06 mm of separation. Calibrate to .757 and repeat the trial
with the idle, walk and jog channels. These clips have almost identical
finger poses. They do not represent three independent hand shapes.

| Shorter rig, ticks 15–24 | Gait range (mm) | Corrected range (mm) | Corrected after replica rounding (mm) |
| --- | ---: | ---: | ---: |
| Prone | 60.1 to 74.0 | −4.7 to 3.8 | −4.88 to 3.79 |
| Offset | 60.8 to 75.0 | −4.2 to 4.5 | −4.40 to 4.81 |

Ranges span the lowest point on each hand at each tick. The rounded
column emulates f32 relative positions, millimetre rounding and signed
quaternion component rounding. It does not exchange network packets.
On the offset start one hand still reached 66.3 mm below the plane
before the plant. The full reach male rig retained up to 19.2 mm
penetration during the plant. Solving this requires revisiting wrist
orientation and the capsule model. Neither result proves palm support.
The measured models and timings were used for calibration. Other
meshes, animation phases and lower detail geometry remain untested.

Run with the installed CC0 bodies and motion library. The export path
receives three JSON arrays of 120 ordered poses from the integration
tests. Each row contains the 15 world-space centres and rotations.

```sh
export OSAGE_RISE_VIEW="$PWD/bench/out/hand-clearance"
cargo test --release -p osage-world-paris --features road-animation --test road_impact recovery::
node worlds/ville-paris/visit/route/check-rise-hands.mjs "$OSAGE_RISE_VIEW"
```

The check compares each correction with the free-motion display at
the same time, keeps the full reach and back controls unchanged,
checks held detail and restoration, bounds entry and release depth
against the earlier worst depth or 5 mm, and reports the controlling
bone, minimum, maximum and worst height over the first 40 ticks.

### Palm orientation and reach trial, 2026-12-17

D-327 measures the lowest hand vertex. A fingertip can pass that
test with the palm still in the air. Record the minimum among
vertices most influenced by the hand bone separately, plus the
wrist joint height and the shoulder to wrist reach budget. Keep
the D-327 full-hand, stale packet and restoration checks.

Reuse the [two-link construction](../algorithms/grounded-rise.md#hand-placement-on-the-belly)
and the [Kovar plant comparison](#ground-transfer-trial-2026-12-17).
An explicit wrist goal can orient the palm and hold its centre but
may exceed the displayed chain's reach. Test the actual lengths and
clearance before choosing the support window. Compare against keeping
the current mapped wrists and moving only the fingers. Seek at least
five consecutive samples with both palm minima within 5 mm of the
road on both rigs, no worse whole-hand penetration and no additional
arm stretch. Retain the solver, collision decisions and coarse poses.

At tick 24, placing the wrist 30 mm above the distal plant would
require 513–521 mm on the male left and 561–569 mm on the female
left. Bind chains measure 495 and 489 mm. In D-327 the shorter
displayed upper arm already varies between 266 and 332 mm against
240 mm at bind on these samples. Its left palm minimum is 88–96 mm
above the road. Compare a display-only reach with the elbow pole
from the received pose, easing back to D-327 before extension. Check
the actual displayed lengths against the previous pose and bind at
full support. The bind thumb sticks down by 67–88 mm. Test pivoting
it out of the plane while the other fingers extend.

### Palm reach results

Use the same [export and browser check](#prone-skin-results).
During ticks 15–19 the largest absolute palm minimum was 0.12 mm
on the full reach body and 4.20 mm on the shorter one. The point
is the lowest indexed vertex with the hand bone as dominant weight.
This does not measure a contact patch. The test checks the 5 mm
limit separately for each side, tick, model and drop with and
without replica rounding. Raw wrist movement from the first planted
sample stayed below 0.001 mm. Upper and lower lengths matched bind
within 0.01 mm during the plant. No segment exceeded the larger of
its bind and incoming lengths by 0.01 mm during the first 40 ticks.

Keeping the incoming curl through a wrist rotation could drive
fingers 78 mm below ground during release in an early experiment.
Bound the four finger chains with joint spheres while the wrist
rolls, then solve the arm to the adjusted height. The thumb uses
a separate rotation. After emulated packet rounding, whole-hand
minimum heights on ticks 15–24 ranged from −1.28 to +4.38 mm on
the full reach model and −3.85 to +1.46 mm on the shorter model.
The offset entry still reaches −33.0 and −66.3 mm before the plant.
The largest elbow or wrist centre step through tick 40 was 96.73 mm.
This approaches the 100 mm test limit. The supported interval lasts
only five samples at 60 Hz. No reaction forces or dynamic balance
are inferred. The wall replay lands on the back and serves as a
control only. Raw replica alignment uses the uncorrected skeleton
path separately from the visible prone arm test.

### Support transfer review, 2026-12-17

D-328 measures skin clearance. Compare its unchanged physical track
with the mass projection under static equilibrium and the dynamic
[zero-tilting moment point](https://scaron.info/robotics/zero-tilting-moment-point.html)
against the [planar support area](https://scaron.info/robotics/zmp-support-area.html)
described by Stéphane Caron. The static test needs only positions
and masses. Dynamic balance also depends on acceleration and angular
momentum. Treat each capsule as a point mass at its centre for a
first moment estimate. This includes orbital motion but omits segment
spin. Evaluate centred differences at 60 Hz and report nonpositive
total normal force separately. Acceleration is sensitive to interpolation
corners. Neither test establishes friction or joint torque feasibility.

Use the same back, prone and offset starts. Include projected end sphere
centres within 5 mm of the horizontal floor. Measure the sagittal
distance outside their span before and after the feet are planted.
During a hand and knee transfer estimate the share of the vertical
load needed at the hands when the support groups are distinct.
Seek lower imbalance during the final extension without increasing
the peak pelvis step beyond 5 cm, losing either hand or moving a
planted foot. Preserve the final animated handoff and wall guards.

### Extension candidates before integration

The preliminary D-328 replay gave 112 mm mean static and 175 mm mean point-mass dynamic
sagittal miss over ticks 85–119. The pitched foot capsules touch
only on the toe side. A trial with 104 degree knee flexion at the
squat and ankle angles −40 and −10 degrees brought these to 12 and
102 mm. Reject it. It raised the prone descent past 65 mm and the
browser test of the left foot's dominant vertices showed 47 mm of
heel intrusion on the full reach body at tick 120 against 17 mm for
D-328. The squat with the original 112 degree knee and the same
ankles ended with the same intrusion. Keep the existing sole angle
and upright endpoint. Compare pitch changes of the pelvis and spine
with compensating hip flexion. Seek lower mean static and dynamic
miss during extension without worsening either mean by more than
5 percent during ticks 49–84. Preserve the final feet and cooldown.

### Extension measurement

For each of 15 point masses, compute the force required to accelerate
it against gravity (9.81 m/s²). Write x for distance along the
landing heading relative to the current pelvis, y for height above
the road and F for that force. Divide the sum of x Fy − y Fx by the
sum of Fy. Compare this coordinate and the static mass projection to
the interval of cap centres near the ground. A miss is zero inside
the interval. The projection ignores lateral instability. A positive
miss identifies an inconsistency in this simplified model.

If both groups are present, hands entirely forward of the remaining
contacts and the required pressure coordinate between the groups,
compute hand share from the two lever arms. Moving both resultants
to their forward extremes gives the lower bound. Moving both back
gives the upper bound. Report the envelope across qualifying samples,
including the sample count. This is a fraction of the required
instantaneous normal reaction. It is not a measured fraction of
body weight.

A local parameter sweep tested squat keys followed by temporary
pitch adjustments during extension. The selected lean has one
additional pelvis rotation and two compensating hip rotations per
extension sample. Keep the original squat. Additional spine rotation
gave similar mean miss at the cost of another moving joint. This
is a calibration on the three fixtures. No improvement over a
feedback balance controller has been demonstrated.

### Extension results

Run the [three rise exports](#prone-skin-results) with the test
harness output enabled by appending `-- --nocapture`. Keep the old
exports for the baseline. Use the horizontal unit heading from the
landing. If reading JSON alone, normalize the horizontal projection
of the final pelvis forward vector. The preliminary sweep omitted
this normalization on the tilted bind pelvis, understating the
distances by about 1.2 percent. The table uses normalized headings.
The release test uses the landing yaw directly.

| Samples | Start | Mean static miss before → after (mm) | Mean dynamic miss before → after (mm) | Peak dynamic miss after (mm) |
| --- | --- | ---: | ---: | ---: |
| 49–84 | Back | 306 → 306 | 561 → 558 | 830 |
| 49–84 | Belly and offset | 174 → 174 | 667 → 670 | 1,367 |
| 85–119 | All three | 114 → 94 | 177 → 100 | 300 |

The changed acceleration at tick 84 accounts for the small increase
on the belly. All samples had positive estimated normal reaction.
On ticks 15–24 the hand share envelope was 54–68 percent on the
belly and 45–64 percent after the offset impact. Both spans had ten
qualifying samples. Peak root steps were 23.4 and 31.5 mm. The
skin clearance checks passed on the new exports. At the wall, 1,080
decoded capsule checks retained 48.8 mm minimum clearance. These
are scripted trials and the three extensions share the same target
rotations. The large mid-rise miss remains unresolved.

### Knee to foot transfer trial, 2026-12-17

Reuse the [support review](#support-transfer-review-2026-12-17) and
the [hand and foot trials](#prone-hand-trial-2026-12-17) on the same
15-body rig. The D-329 prone tuck puts the feet about 0.4 m behind
the resting pelvis. With contact constraints in place, the following
36 samples require a rapid backward shift. Compare increasing hip
flexion after releasing the hands with retiming the same leg path.
Keep the first 24 samples, existing support and clearance guards,
and terminal posture. Aim to halve the prone mean dynamic sagittal
miss on ticks 49–84, without increasing the mean static miss or
shifting the problem into ticks 25–48. Check both intervals for
unloaded samples and excessive root steps. Recheck the offset impact
and the wall case independently. The landing point can change if the
projected tuck changes, so measure the resulting displacement too.

### Knee to foot results

Use the [three rise exports](#prone-skin-results) with
`-- --nocapture`. Compare D-329 to the revised tuck. The exploratory
sweep varied pelvis, hip, knee and ankle pitches, then the joint
clock. Earlier retiming with a single constant skew and the deeper
tuck reached about 367 mm of mean dynamic miss. Changing the skew
over the interval allowed earlier foot contact and less acceleration
near the support change. Reject settings with excessive foot travel,
pelvis descent or nonpositive required vertical load. Retain the
5 mm contact tolerance and the sagittal test described above.

| Samples | Start | Mean static miss before → after (mm) | Mean dynamic miss before → after (mm) | Peak dynamic miss before → after (mm) |
| --- | --- | ---: | ---: | ---: |
| 25–48 | Belly | 246 → 186 | 208 → 141 | 479 → 453 |
| 25–48 | Offset | 239 → 167 | 213 → 144 | 459 → 459 |
| 49–84 | Both prone starts | 174 → 150 | 670 → 266 | 1,367 → 660 |
| 49–84 | Back | 306 → 306 | 558 → 558 | 830 → 830 |

The two prone exports matched their original first 24 samples.
After the hand plant, the first sample with both foot capsules
within 5 mm of the floor moved from tick 62 to 48. Both calf
capsules were still in range at 48. The standing midpoint moved
149 mm towards the original pelvis. Peak root step fell from
31.5 to 23.4 mm, and descent fell from 53.6 to 37.8 mm. No sampled
required vertical load was nonpositive. Motion of the left foot
centre at contact after the offset impact remains 295 mm.

The hand skin check passed. A separate local check on the left foot
at tick 48 put the lowest dominant foot or toe vertex at 0 mm and
−2 mm on the two bodies, previously 206 and 205 mm. Worst depth
over ticks 25–84 remained 18 and 16 mm. The regional clear and
wall exports were byte-identical to D-329. They exercise the back
only. A shifted prone reservation remains sensitive to obstacles.
The test uses the same starts as the calibration. The remaining
pressure miss is substantial and no physical support is applied.

### Offset foot release review, 2026-12-17

The offset left foot covers 295 mm in consecutive contacts through
tick 11, then lifts at tick 12. The horizontal prone drop travels
19 mm on that side. At tick 8 the offset foot alone sets floor
height. Review the [plant constraint comparison](#ground-transfer-trial-2026-12-17)
and the [D-330 transfer](#knee-to-foot-results). A fixed horizontal
foot goal needs an additional reach solve and may drag the pelvis
away from the resting pose. First compare easing the knee into
flexion sooner with delaying the hip until the foot is clear.
Prefer a symmetric rule for both legs. Target less than 25 mm on
each foot in both prone starts. Keep at least 20 contact samples
through tick 84, check clearance above the contact threshold, peak
foot steps, pelvis steps, early pressure miss and hand support.
Preserve the D-330 tuck, wall checks and extension. Check the
displayed shoe independently of its capsule.

### Offset release results

D-331 advances knee flexion on both sides for the first 11 samples.
The boost falls quadratically to zero at tick 12. On the same solved
starts a constant knee time multiplier of 2.1 reduced offset left
travel to 16.6 mm but raised the largest foot step from 48.2 to
65.7 mm. Extending the boost to tick 16 raised offset left clearance
at tick 8 to 27.9 mm but increased mean early pressure miss to 161.1 mm.
The shorter boost keeps that miss below 140 mm on the offset trial.

Repeat the release build and skin check from the palm trial above.
Travel sums horizontal centre displacement between consecutive foot
capsule contacts within 5 mm of the floor through tick 84. D-330
started at tick 1. D-331 also checks the transition from solved rest
to tick 1. This accounts for essentially all remaining travel. With
the original window all four values are below 0.01 mm after the change.

| Start | D-330 L/R travel mm | D-331 L/R including rest mm | L/R contact ticks | L/R clearance tick 8 mm | Peak foot step mm |
| --- | ---: | ---: | ---: | ---: | ---: |
| Prone | 19.3 / 16.3 | 5.3 / 8.9 | 38 / 38 | 29.8 / 46.6 | 37.3 |
| Offset | 295.2 / 5.2 | 10.2 / 6.7 | 39 / 38 | 9.7 / 54.8 | 48.2 |

The centre can travel while a foot rolls. The displayed check also
requires both skinned feet above 5 mm on ticks 5–12 for both models,
all three locomotion inputs and raw and quantized poses. On the old
offset trial the male left forefoot failed at −1.8 mm on tick 5.
At tick 8 the new left foot clears the floor by about 11 mm on the
male model and 19 mm on the female model. This checks separation,
not horizontal displacement of a planted toe.

Mean sagittal pressure miss over ticks 2–24 rose from 145.0 to
150.8 mm prone and from 136.9 to 138.5 mm offset. Peaks rose from
618.4 to 625.0 and from 361.4 to 379.2 mm respectively. Neither
trial lost positive vertical load. Both keep 13 contacts per hand.
Exported poses agree with D-330 from tick 12 onward and throughout
the back rise. The wall replay is unchanged. This measures a
kinematic adjustment on two starts, with no external human reference.

### Supine transfer review, 2026-12-17

Reuse the [support comparison](#support-transfer-review-2026-12-17)
and the [prone timing experiment](#knee-to-foot-results) on the same
rig. The back rise has a 558 mm mean sagittal pressure miss during
ticks 49–84. Compare retiming alone with rolling the pelvis forward
before the transfer, keeping the hips and ankles within their stops
and reserving the resulting foot midpoint. Target less than 350 mm
mean dynamic and 250 mm static miss, with no unloaded samples in
that interval. Track both prior windows, pelvis steps, contact counts,
foot travel, landing displacement and wall clearance. Preserve the
prone solutions and the extension. These are internal comparisons
against the same point-mass approximation.

### Supine transfer results

Compare D-331 to the same horizontal back drop using the [rise
exports](#prone-skin-results) and the displayed skin check. The
exploratory grid varied tucked pelvis, hip and ankle angles and
the two coefficients of the joint clock. Timing alone with
t + (1 − t)t(1 − t) before easing reduced the mean dynamic miss
to 311 mm but raised its peak to 962 mm. Adding a −55 degree
pelvis and −30 degree ankle reduced the mean to 247 mm and the peak
to 686 mm. Reject that combination because the male heel reached
75 mm below the floor. Bringing the arms forward permits a smaller
change in foot pitch.

D-332 uses the [back transfer](../algorithms/grounded-rise.md#transfer-from-the-back).
All distances below are millimetres. Peak is the largest dynamic
miss in each window.

| Ticks | Static mean D-331 → D-332 | Dynamic mean | Peak |
| --- | ---: | ---: | ---: |
| 2–24 | 88.8 → 90.4 | 119.5 → 135.0 | 245.8 → 256.4 |
| 25–48 | 95.6 → 82.4 | 101.4 → 116.8 | 247.2 → 381.4 |
| 49–84 | 305.8 → 282.6 | 558.0 → 337.1 | 830.1 → 829.3 |
| 85–119 | 94.1 → 94.1 | 99.8 → 99.8 | 299.7 → 299.7 |

The dynamic target passed. The static target of 250 mm was missed
by 32.6 mm. The peak hardly changed and both earlier dynamic means
regressed. All four windows kept positive vertical load. Each foot
had 36 contact samples through tick 84, up from 33, with less than
0.01 mm of horizontal centre travel in consecutive contacts.
The pelvis step stayed below 23.5 mm. The standing point moved
1.4 mm and both prone exports remained byte-identical.

The skin check now measures both feet on ticks 45–84, including
replica rounding and three locomotion inputs. Worst signed heights
were −18.04 mm male and −17.09 mm female. A 19 mm depth guard
detects the discarded heel placement. Floor penetration remains
visible. In the [wall replay](#solid-wall-and-patrol-return) the decoded capsules cleared
the wall by at least 234.7 mm over 1,080 checks. The wall replay
also exercises a detour, so its path differs from this open drop.
These results cover a scripted back rise. Real momentum transfer
and human reference data remain open.

The peak is at tick 53. In the 5 mm contact band the pelvis still
shares support with the feet at ticks 49 and 50. Only the feet
remain at tick 51. At tick 53 the mass projection still falls
549 mm behind the active support and the required pressure point
falls 829 mm behind it. The arm reach supplies no floor contact
there. A further timing adjustment alone would need to account
for this loss of support.

### Supine hand support review, 2026-12-17

Reuse the [analytic reach comparison](#prone-hand-trial-2026-12-17)
and [support bounds](#support-transfer-review-2026-12-17). D-332
reaches forward without hand contact during lift. Its shoulder is
484 mm high at tick 48, 550 mm at tick 52 and 614 mm at tick 54.
With 575 mm of arm and a 41 mm cap radius, an anchored push may
bridge lift-off but cannot continue to tick 56 at the existing height.
Compare a fixed pair behind the pelvis against the forward reach.
Aim for bilateral contact across ticks 49–53, endpoint drift below
1 mm, mean static miss below 250 mm and dynamic miss below 300 mm
on ticks 49–84. Check peak errors, early windows, both feet, arm
steps, skin depth and the wall replay. Retain the full forward reach
as fallback if the arm motion is discontinuous or beyond reach.

### Supine hand support results

Use the [same three exports and skin check](#prone-skin-results)
as D-332. Compare the forward reach with D-333's fixed push. On the
pilot with 350 mm lateral and −300 mm forward offsets, prioritising
height during release produced a 118 mm arm centre step, triggering
the 100 mm guard. Preserving direction reduced this to 70 mm. The
remaining peak pressure miss was 904 mm. The subsequent sweep
varied hand spacing, fore-aft offset, release duration, spine pitch
and the transfer clock. The [selected push](../algorithms/grounded-rise.md#transfer-from-the-back)
keeps the existing peak guard. The two prone exports are unchanged.

| Back rise ticks | Static mean D-332 → D-333 mm | Dynamic mean mm | Dynamic peak mm |
| --- | ---: | ---: | ---: |
| 2–24 | 90.4 → 88.8 | 135.0 → 108.3 | 256.4 → 370.2 |
| 25–48 | 82.4 → 85.4 | 116.8 → 115.9 | 381.4 → 252.2 |
| 49–84 | 282.6 → 245.0 | 337.1 → 287.8 | 829.3 → 826.0 |
| 85–119 | 94.1 → 94.1 | 99.8 → 99.8 | 299.7 → 299.7 |

All windows retained positive vertical load. Hand contact counts
increased from one to 15 per side. The cap centres stayed fixed
within 0.001 mm during ticks 42–53. Hand body centres travel
15.3 and 15.1 mm over consecutive near-floor contacts. Both feet
retain 36 contact samples and the pelvis step peaks at 23.4 mm.
The estimated pressure lies between hands and feet at ticks 51
and 52 after the pelvis clears. At tick 53 the dynamic miss is
about 39 mm. The peak moves to tick 57 after release. The early
peak increased and the push does not resolve balance after release.

On both meshes, over idle, walk and jog inputs, the lowest visible
hand vertices stay between −2.3 and +4.7 mm during ticks 42–53,
including replica rounding. The wrist stays fixed within 0.001 mm
through tick 51 on raw poses. The shorter body rolls onto its
fingers sooner. The largest displayed elbow or wrist step from
tick 32 to 64 is 84.9 mm or less. The [wall replay](#solid-wall-and-patrol-return)
keeps 234.7 mm minimum clearance over 1,080 decoded capsule checks.
These are prescribed contacts. They do not prove that the shoulders
or wrists could deliver the required forces.

For a detour sensitivity check, hold the solved start fixed and
evaluate the trajectory builder at the pelvis projection and every
5 degrees on six circles of radii 0.1 to 0.6 m in 0.1 m increments.
Both revisions built all 433 trajectories before wall, navigation
and occupancy checks. D-333 held both caps within 0.001 mm of their
targets on ticks 42–53 throughout the sweep. Peak arm centre step
rose from 40.1 to 64.4 mm. The integrated
`back_push_stays_fixed_during_sideways_detours` case uses the
walk grid and refuses destinations until the lateral offset exceeds
300 mm, once on each side.

### Supine release review, 2026-12-17

Reuse the [support comparison](#support-transfer-review-2026-12-17)
and the [fixed hand trial](#supine-hand-support-results). The
estimated vertical load drops from 1,121 N at tick 55 to 365 N at
57 while the body is still accelerating forward. Compare retiming
the arm release alone with retiming the body after the hand plant.
Keep both hands through tick 53, preserve the pressure bounds at
ticks 51–52 and do not increase the mean dynamic or static miss
over ticks 49–84. Target a peak below 700 mm against 826 mm.
Check minimum load, arm steps, lateral detours, displayed skin
and clearance. Retain the same endpoints, fallback and duration.

The baseline also has an 822 mm miss at tick 83, in the opposite
direction. A local change at release cannot reduce that later peak.
Compare earlier braking with the same cubic easing by advancing
the transfer clock near its end. Also evaluate a short change in
spine pitch after the hands release. Stay within the spine stops
and check the transition to extension on ticks 84 and 85.

### Supine release results

Compare D-333 with the [release and braking adjustment](../algorithms/grounded-rise.md#release-and-braking)
using the same [back rise export](#prone-skin-results). Changing
only the arm release to r − r²(1 − r)² before cubic easing reduced
the dynamic mean from 288 to 275 mm but increased the peak from
826 to 858 mm. A spine adjustment ending at tick 63 cannot change
the 822 mm error at tick 83. Varying the start of braking separately
lets both peaks fall. The search compared different clock offsets,
spine flexion durations and arm release curves on the same recorded
start. The hold and extension durations were fixed.

D-334 changes only supine ticks 54–83 on the three recorded starts.
The earlier and later poses and both prone exports match D-333.
At tick 53 the centred difference already sees the new tick 54.

| Back transfer | D-333 | D-334 |
| --- | ---: | ---: |
| Dynamic miss at tick 53, mm | 39 | 91 |
| Dynamic miss at tick 57, mm | 826 | 641 |
| Dynamic miss at tick 83, mm | 822 | 684 |
| Peak dynamic miss on ticks 49–84, mm | 826 | 692 |
| Mean dynamic miss on ticks 49–84, mm | 287.8 | 275.6 |
| Mean static miss on ticks 49–84, mm | 245.0 | 239.9 |
| Minimum estimated vertical load on ticks 49–84, N | 300 | 304 |
| Peak arm centre displacement per tick, mm | 57.4 | 68.2 |

The peak now occurs at tick 55. Both hands remain fixed through
tick 53, both feet keep 36 contact samples and the peak pelvis
step remains 23.4 mm. In the same 433 trajectory sensitivity check
both versions hold the hand targets. Maximum arm step across those
detours rises from 64.4 to 72.9 mm. The integrated guard limits
open-drop arm steps to 75 mm during release. The production guard
for arbitrary starts remains 100 mm. The mass projection is still
over half a metre behind the active support at tick 55. This is a
timing improvement on one solved start. Matching a human rise and
balancing the body under contact forces remain open.

### Supine sole review, 2026-12-17

At D-334 the seated hip and knee are at the −90 and 125 degree
stops. The pitched foot capsule only supports the toe side. A
[previous flat capsule trial](#extension-candidates-before-integration)
made the skinned heel sink further. Before bringing the physical
heel down, compare the raw display with a sole target relative to
the lower cap. Reuse the [stance comparison](../algorithms/cyclic-foot-contact.md)
of Kovar, Schreiner and Gleicher and Johansen, and the existing
[two-link hand solve](#prone-hand-trial-2026-12-17). The regional
viewer can join midway and cannot rely on a recorded touchdown.
Recover the plane independently on each detailed pose. Compare
direct translation with preserving both incoming segment lengths
and the incoming knee plane. Keep the pelvis, other limbs, physical
poses, approach before tick 36 and packet restoration unchanged.
Target less than 5 mm visible sole height error on both rigs from
tick 50 through 120 including rounding. Track approach depth, knee
steps, foot drift and any added joint stretch. Check the held pose
and the wall trace. This is a prerequisite for changing support
geometry. It cannot change the measured pressure error on its own.

### Supine sole results

Run the [prone skin export](#prone-skin-results) and then
`node worlds/ville-paris/visit/route/check-rise-hands.mjs "$OSAGE_RISE_VIEW"`.
The D-334 display failed the new check at −18.10 mm on the prone
male model. Translating just the ankle changed shin length by up
to 16 mm and still left a 6.42 mm heel penetration on the back.

D-335 tested both feet on two models across three starts and
three approach speeds, with and without packet rounding. Across
the 18 groups, penetration from tick 36 through 120 peaked at
3.79 mm. The largest positive gap from tick 50 through 120 was
2.96 mm or less. Peak knee step was 26.85 mm, segment length
change below 0.001 mm and measured planted toe drift below 2 mm.
Check the held packet at tick 53, cooldown and pose restoration.
The SwiftShader replay of the male back transfer at tick 53
measured left sole penetration of 17.64 mm before and 1.55 mm
after. The wall replay retained 235 mm clearance rounded to the
nearest millimetre. These comparisons measure display geometry
against D-334. They do not establish human balance, performance
against a full footskate cleanup implementation or continuity
into the subsequent walk.

### Supine heel review, 2026-12-17

Reuse the [support projection](#support-transfer-review-2026-12-17)
and the [sole measurements](#supine-sole-results) on the same starts.
D-335 keeps the capsule pitched down while the hands release. Compare
a transient ankle rotation to the sustained flat key rejected in
the [extension trial](#extension-candidates-before-integration).
Bring both end spheres onto the road through release and roll onto
the forefoot before reaching the −40 degree stop. Keep the extension
and prone path unchanged. Target less than 200 mm static and 260 mm
dynamic mean error during transfer with peak below 700 mm. Check
hand hold, load, ankle limits, visible sole height and drift. Report
any increase in the earlier errors and changes in landing position.

### Supine heel results

Repeat the [skin export](#prone-skin-results) and inspect the transfer
lines with `-- --nocapture`. Compare D-335 and D-336 at 60 Hz. The
exploratory grid used the same solved back start. Holding only the
ankle correction through tick 65 and releasing by tick 81 delayed
touchdown to tick 52 and increased the dynamic peak to 777 mm.
Advancing the pelvis by 6 degrees with 15 degrees of spine flexion
brought the peak to 630 mm but left the shorter model's hand 35 mm
above the floor. Retain the [combined change](../algorithms/grounded-rise.md#transfer-from-the-back)
with 4.5 degrees of additional pelvis pitch and 11.25 degrees of
spine flexion. The original arms and hand targets still apply.

| Back drop, mm | Static mean D-335 → D-336 | Dynamic mean | Dynamic peak |
| --- | ---: | ---: | ---: |
| 2–24 | 88.8 → 91.8 | 108.3 → 110.6 | 370.2 → 365.6 |
| 25–48 | 85.4 → 82.0 | 115.9 → 108.9 | 252.2 → 242.7 |
| 49–84 | 239.9 → 177.1 | 275.6 → 222.3 | 692.0 → 648.2 |
| 85–119 | 94.1 → 94.1 | 99.8 → 99.8 | 299.7 → 299.7 |

The landing moves 3.44 mm. Both feet still have 36 contact samples.
At tick 55 the heel clearance falls from 20.68 to 0.29 mm. Both
ends of each foot capsule are within 2 mm of the road on ticks
50–66. Check ankle stops throughout ticks 48–84. Minimum estimated
vertical load during transfer rises from 304 to 314 N. The dynamic
peak moves from tick 55 to 83. At tick 55 the static gap falls
from 577 to 435 mm and dynamic miss from 692 to 581 mm. The first
window regresses slightly on both means. The same 433 detours
retain both hand targets and a peak arm step below 73 mm. Both
prone exports match byte for byte.

With the [display correction](../modules/grenelle-recovery-view.md)
both back-rise models keep sole penetration below 1.28 mm from
tick 36 and visible gap below 0.80 mm from tick 50, including
network rounding. Maximum planted toe drift is 1.22 mm. The integrated wall replay
checks 1,080 decoded capsules with 234.83 mm minimum clearance.
The SwiftShader pass covers both models. These
are correlated samples of one back drop. The remaining gap after
release is large. Neither the force estimate nor an authored
heel roll establishes that a person can execute this trajectory.

### Human reference review, 2026-12-17

[VanSant (1988)](https://pubmed.ncbi.nlm.nih.gov/3340655/) observed
32 young adults over ten attempts each. A quarter used a similar
symmetric sequence through sitting and squatting. This supports
the choice of strategy without validating its timing or loads.
In the [2023 floor rise study](https://www.mdpi.com/1660-4601/20/4/3507)
the 12 older adults initiating with a sit-up went on to different
transfers, including rolling and pivoting. The discussion reports
mean peak hip and knee flexion of 97.3 and 129.1 degrees, with
standard deviations of 11.2 and 14.0 degrees. These values mix
strategies. Do not prescribe these means or the cohort duration
to the generic character.

Compare the D-335 and D-336 back exports in the same rig coordinates.
Use the [wire landmarks](../modules/grenelle-recovery-view.md) to
remove bind rotations. Report each leg's maximum hip and knee
flexion over all 120 ticks and the first tick of simultaneous peak
flexion. Check that the seated posture and the crouch are distinct
and that the pitch limits still hold after network rounding. These
are parent-relative rotations of the simulated segments. Clinical
markers and axes differ. Avoid a pass threshold based on a human
mean. A matched young-adult reference trajectory is still missing.

### Human reference results

Run `check-rise-hands.mjs` as in the [skin export](#prone-skin-results).
Read the four `back flexion` rows for each export. Project the rotated
downward bind direction into the parent's sagittal plane, taking
forward thigh rotation and backward shin rotation as positive.
On both legs and both versions the first simultaneous maxima within
0.01 degree occur at tick 48. The hip and knee then flex by 90 and
125 degrees. At tick 84 the angles are 89 and 112 degrees. Maximum
change due to packet rounding over 120 samples was 0.00414 degree
or less on D-335 and 0.00354 degree or less on D-336. A negative
control rotated the left calf one additional degree in the thigh
frame at tick 48 of a copy of the D-336 export. The check rejected
the resulting 126 degree flexion.

The peaks fall 7.3 and 4.1 degrees below the respective means in the
[reference review](#human-reference-review-2026-12-17). Both peaks
are at the rig stops. Neither discriminates the two transfers despite
the measurable change in pressure error. Further work should compare
time histories of trunk inclination, hand release and pelvis advance
relative to the planted feet against a matched maneuver. Peak
flexion alone cannot establish realism.

### Segment rotation review, 2026-12-17

Before advancing the trunk, check whether D-336's pressure estimate
is sensitive to segment spin. Revisit [Caron's ZMP derivation](https://scaron.info/robotics/zero-tilting-moment-point.html)
and the [prior orbital estimate](#support-transfer-review-2026-12-17).
Use the same Rapier 0.36.1 ball and Y capsule mass properties as
the passive rig. Compare the orbital estimate to a Newton–Euler
estimate including the time derivative of each segment's spin
angular momentum. Differentiate world momentum across adjacent
interval midpoints. A local angular acceleration multiplied by
a fixed world tensor would miss changes in the tensor's orientation.
Keep the same three starts, support sets and 60 Hz samples.

Verify the sign and scale against constant and accelerating rotation,
including equivalent quaternion signs, a rotated heading and an
anisotropic tensor. Require the exact orbital result at rest. Record
both peaks, means and the largest pressure change. Inspect the trunk,
pelvis and shoulder reach as the hands release. Keep all existing
orbital guards. Treat a change above 20 mm in the transfer mean or
50 mm in the peak as material when comparing new timing candidates.

### Trunk and pelvis timing review, 2026-12-17

At D-336 the shoulder rises from 423 mm at tick 48 to 538 mm at
53 and 614 mm at 55. The 41 mm hand cap and roughly 569 mm reach
budget cannot hold that shoulder at tick 55 even directly above
the hand. The pelvis moves forward by just 4 mm from tick 48 to
53, while the trunk remains 36.5 degrees behind vertical. The
[human comparison](#human-reference-results) also shows that the
hip and knee are at their stops. A longer fixed hold alone would
overextend the arm. Compare earlier joint motion with independent
spine timing within the [existing release](#supine-release-review-2026-12-17).
Require both hand contacts on ticks 42–53, the heel and visible
skin checks, the prior orbital guards and no increase in mean
rigid-segment error over the transfer. Aim to bring the trunk at
least five degrees further forward at tick 64, reduce the mean
static gap and keep the pressure peak below 650 mm in the orbital
model. Record reach and contact failures, including detours.

### Moving foot midpoint review, 2026-12-17

An initial D-337 candidate applied the extra trunk lean to all
assisted releases. The [433 detours](#supine-heel-results) move
both feet during the transfer and add translational acceleration.
Holding a fixed hand target alone did not expose a regression.
Across the grid the median rigid-segment mean error rose from
116 to 139 mm and only 24 cases improved. Use the existing split
between a fixed plant and a moving foot midpoint. Preserve the
D-336 clock and spine on every detour. Compare all 433 trajectories
sample by sample, including the hand plant, and require no change.
Recheck the integrated sideways landings through the end of the
transfer. This cannot remove foot sliding during a detour.

### Segment rotation results

Run the [same three exports](#prone-skin-results) with
`-- --nocapture`. The `rigid` lines follow the orbital estimates.
For each pair of normalized world orientations a, b choose the
quaternion signs for a nonnegative dot product. Compute the local
short-arc rotation vector of a⁻¹b times 60. Multiply by the local
inertia and rotate into the world using the normalized sum of a
and b. This is the interval midpoint spin momentum. Difference
successive values at 60 Hz. Project the sum of rates onto forward
cross up and add it to the orbital numerator before dividing by
normal load. Samples with nonpositive load remain excluded and
counted. No momentum estimate feeds back into the solver.

The [rigid pressure estimate](../algorithms/segment-spin-pressure.md)
gives a −360 mm shift in the analytic control for 18 rad/s² about
the local X axis with 2 kg m² inertia under 100 N. The constant
velocity test about an oblique axis checks the gyroscopic term.
On D-336 the back transfer mean miss increases from 222.3 to
223.4 mm and the peak from 648.2 to 671.4 mm. The largest pressure
change on ticks 49–84 is 31.8 mm. Neither mean nor peak crosses
the planned materiality threshold. On the offset drop a single
early pressure sample changes by 58.4 mm. With spin included, the
back pressure at tick 52 lies about 4 mm outside support even
though the orbital projection passes. The old hand share estimates
remain point-mass estimates. The rigid estimate still omits contact
friction, muscle limits and interpolation between ticks.

### Trunk and pelvis results

Compare D-336 with D-337 using the [transfer tests](#segment-rotation-results).
The exploratory timing grid varied the clock, the magnitude and
duration of the early spine flexion and an overlapping longer lean.
Advancing the whole transfer with 0.83 − 0.96t in the lead term
reduced the rigid peak to 586 mm but lifted a visible male hand
6.12 mm. A five-degree nominal lean with lead 0.83 − 1.05t and
braking coefficient 0.18 barely cleared the minimum load at 300.4 N.
Changing the short flexion from ten to eleven ticks did not retain
a qualifying candidate in that grid. Keep the original poses through
tick 53 and [adjust only the release](../algorithms/grounded-rise.md#release-and-braking).

| Back transfer, ticks 49–84 | D-336 | D-337 |
| --- | ---: | ---: |
| Trunk inclination at tick 64, degrees forward | 0.87 | 5.90 |
| Shoulder position at tick 64, mm forward of the starting pelvis | 11 | 45 |
| Mean static miss, mm | 177.1 | 171.0 |
| Mean orbital miss, mm | 222.3 | 217.7 |
| Peak orbital miss, mm | 648.2 | 640.5 |
| Mean rigid miss, mm | 223.4 | 222.1 |
| Peak rigid miss, mm | 671.4 | 631.2 |
| Rigid miss at tick 57, mm | 406 | 622 |
| Rigid miss at tick 64, mm | 63 | 32 |
| Minimum estimated normal load, N | 313.6 | 302.3 |

Only back ticks 54–83 differ. Both prone exports are unchanged.
The displayed hand gaps stay below 4.51 mm on both models and the
wall replay retains 234.83 mm clearance over 1,080 decoded capsules.

The lower peak comes at a cost just after hand release. The rigid
peak moves from tick 83 to tick 55. The static gap at tick 55
remains about 435 mm. The pelvis still advances only 4 mm through
tick 53. Compare the mean improvement of 1.3 mm with sensitivity
to the choice of inertia model. This is a result for one solved
start, with no evidence of improvement across human subjects.

### Moving foot midpoint results

Reuse the back start with the preferred landing and 433 synthetic
destinations about the resting pelvis. Take the centre once and
six circles of radius 0.1 to 0.6 m in 0.1 m steps with azimuths in
5 degree steps. Bypass reservation and obstacle checks only in the
sensitivity experiment. On each detour compare the 121 frames
including the initial pose, 15 parts per frame, three centre and
four quaternion components per part. The 22,005,060 bytes of f32
components match D-336 exactly. Peak arm step stays below 73 mm.
The integrated lateral test checks both hand plants, trunk inclination
at tick 64 and final foot midpoint at tick 84 in each direction.
The 433 routes share a single initial pose. Their moving foot
midpoints travel up to 1.053 m. Keeping the earlier clock prevents
the regression but these detours still need a stepping strategy.

## Matched recovery results

2026-12-17, D-338 and D-339. Install the CC0 Quaternius body, walk
library and KinemIQ ground rise from the asset manifest. Use an existing
district manifest for the browser check.

```sh
export OSAGE_RISE_VIEW="$OUT/matched" OSAGE_MATCHED_VIEW="$OUT/region-matched.json"
cargo test --release -p osage-paris-server -p osage-world-paris --features road-animation --test impact_replica --test road_impact -- --include-ignored --nocapture
desc=$(ls -t target/release/build/osage-world-paris-*/out/impact_descriptors.bin | head -1)
OSAGE_RECOVERY_FRAMES="$OUT/region-frames" node worlds/ville-paris/visit/route/check-recovery-view.mjs "$desc" "$OSAGE_MATCHED_VIEW" "$MANIFEST"
```

[Matching](../algorithms/recovery-entry.md) recovered the transformed
0.10 s sample at 1.2 rad to 0.00000028 m endpoint RMS. Both supine
drops retained the solved frame zero after refusing and retrying the
reservation. The prone drop kept D-337. All three reached cooldown
and reactivation with peak anchor error below 0.001 mm.

| Supine drop | Entry RMS | Max pelvis step | Peak gap under lowest non-arm capsule before / after shoulder correction |
| --- | ---: | ---: | ---: |
| Relaxed | 67.2 mm | 17.13 mm | 135.75 / 0.007 mm |
| Arms spread | 216.1 mm | 15.19 mm | 136.01 / 0.006 mm |

Using only the deepest endpoint to choose the shoulder rotation axis
moved a hand over 150 mm in a single step in the prototype. Weighting
all penetrating endpoints kept peak segment steps below 69 mm on
both traces. Left foot centres still travelled 105 and 109 mm
horizontally across consecutive frames within 5 mm of the floor.
This includes rolling. D-337 holds the corresponding centres within
25 mm on its fixed plants. Contact geometry alone cannot certify balance.

In a straight dry crossing sweep use z = 3.3 through 5.5 m at 0.1 m
intervals and 6 through 8 m at 0.5 m intervals, with a 400 tick horizon.
Four of 28 paths missed the patrol. Of 24 transfers only 4.7 m
used the clip. Two (3.8 and 4.6 m) had not resumed at the horizon.
Keep 4.7 m as a positive server regression and 3.5 m as a fallback
regression with and without the solid wall. The sweep is exploratory,
not a representative clip coverage estimate.

The positive fixture produced one transfer, one matched rise and one
return to patrol. The browser decoded 173 root poses with 122 matching
details and held three frames. The peak local position difference
against the native reconstruction was 0.00283 mm. SwiftShader drew
both appearances through 75 rise and cooldown samples. The test wall
in the camera replay is synthetic. The video starts at recovery and
ends before the walker resumes its route.

## Mirrored entries and foot travel

D-340 uses the same commands as the matched recovery trial above.
The coverage sweep is now the ignored integration test
recovery_coverage_across_crossing_positions. The mirrored synthetic
entry retrieved the opposite yaw and the same phase. A mirrored
physical drop also followed the reflected track. On the 28 crossing
positions there were again 24 transfers, one matched rise and 22
resumptions within 400 ticks. Reflection doubled the number of fits
per phase without increasing coverage on this sample.

For each foot sum horizontal centre displacement across consecutive
frames where the lower capsule surface is at most 5 mm above the road.
Samples are ticks 1 through 120 for the local solver. For the network
trial decode matching Root and Limbs at 30 Hz during RiseUp. Reset
the accumulator's previous position on missing detail. Both network
traces have 57 detailed frames and 27 left and 18 right qualifying
intervals. Values include rolling and packet rounding.

| Trial | D-339 left / right (mm) | D-340 left / right (mm) |
| --- | ---: | ---: |
| Relaxed | 105.48 / 26.82 | 16.89 / 16.89 |
| Arms spread | 109.49 / 29.82 | 17.28 / 17.28 |
| Reflected relaxed | unmeasured | 16.89 / 16.89 |
| Client at 4.7 m | 102.65 / 27.44 | 26.46 / 23.77 |

The largest pelvis step on the three matched drops was 17.14 mm.
The browser reconstructed 122 detailed poses in 173 frames. The
positive patrol again resumed by regional tick 284. The test only
measures capsule centres. It does not measure sole slip on a skinned
mesh or prove support against gravity.

## Ranked recovery alternatives

D-341 uses the matched recovery commands above. On the released
road_impact test binary, second_rise_can_land_when_the_first_is_reserved
prepared two entries with the same initial pose. A test-only copy
of the installed CC0 track translates the root by 120 mm over ten
source intervals before foot contact. An attempted replacement with a
missing second name failed and left both tracks intact. The reservation
callback refused the first point and accepted the second, 120 mm away.
The selected source was index one, without reflection. This tests a
distinct landing and does not add a second production asset.

With the single installed clip, recovery_coverage_across_crossing_positions
reproduced 24 transfers, 23 starts of recovery and 22 returns to patrol
in 400 ticks. Of those 23 starts, one used the original track, 13
exceeded the endpoint error threshold, and nine had no eligible
orientation. None of the 22 procedural starts exhausted authored paths
because of clearance or occupancy. At 3.8 m the procedural rise had
started but the patrol had not resumed. At 4.6 m no rise had begun.
The four non-collisions also have no motion decision. The exported
standard, wall and matched traces were byte-identical to D-340.

## Moving recovery entry

Use the [matched recovery commands](#matched-recovery-results) with
these additional exports before the Rust run. Set OUT to an existing
output directory. Run the viewer check on each file after the run.

```sh
export OSAGE_RECOVERY_VIEW="$OUT/control.json" OSAGE_WALL_VIEW="$OUT/control-wall.json"
export OSAGE_BLEND_VIEW="$OUT/blend.json" OSAGE_BLEND_WALL_VIEW="$OUT/blend-wall.json"
```

D-345 searches the [moving tuck](../algorithms/recovery-entry.md#moving-entry)
when a direct match misses the position cutoff. On the D-341 grid
there were 24 transfers in 28 crossings. One direct match at 4.7 m
and 13 transitions at tick 48 brought clip use from 1 to 14. Nine
orientations still used procedural recovery. No rise started at
4.6 m within 400 ticks. The same 22 patrols resumed by 400 ticks.
At 3.8 m the late match resumed within the extended 550-tick check.

For each transition replay with and without the library. Keep an
observer 4 m to the side after the first cue. Compare centres from
common detailed packets by rise phase. Packet counts can differ.
Across the 13 pairs, 23 to 25 shared observations per pair matched
exactly through the tuck. Each pair differed on at least ten later
samples. Compute distance per elapsed 60 Hz step between successive
observations for each stream. Peak pelvis and limb values rose from
23.40 and 85.58 mm to 26.99 and 98.41 mm. The runtime checks every
step of the clip path. Packet averages can hide faster substeps.

The 3.5 m trial also replays beside the wall. The procedural and
4.7 m direct traces retained their previous hashes. In
check-recovery-view.mjs use 30 Hz pairs of consecutive detailed
packets in the same rise mode. Count horizontal foot travel with
the 5 mm criterion above. The open and wall trials agreed on these
values across 54 detailed intervals.

| 3.5 m crossing | Left / right intervals | Left / right travel (mm) | Fastest centre (m/s) |
| --- | ---: | ---: | ---: |
| Procedural | 33 / 33 | 18.24 / 18.16 | Right hand 4.83 |
| Moving entry | 18 / 26 | 64.88 / 27.50 | Left hand 5.83 |

The moving entry gains coverage at a cost in foot travel and peak
hand speed. The contact intervals differ. Check the sole and palm
on the rendered mesh before claiming an improvement in realism.
The browser reconstructed 143 detailed poses on each open trace.
Maximum position error was below 0.003 mm against the exported
skeleton. This checks replication accuracy only.

## Moving entry and visible contacts

D-346 kept 14 of 24 transfers on the clip and 22 resumptions by
400 ticks. All 13 delayed matches again entered at tick 48.
Across these crossings, maximum observed displacement per elapsed
60 Hz tick fell from 26.99 to 20.24 mm for the pelvis and from
98.41 to 85.58 mm for other centres. These are averages between
packets. The 4.7 m direct export and both procedural controls retain
their earlier server paths.

Repeat the moving entry exports above. Use the same descriptor and
dressed district manifest for the browser checks. Set the additional
thresholds only for the two 3.5 m moving entry traces.

```sh
for path in "$OSAGE_BLEND_VIEW" "$OSAGE_BLEND_WALL_VIEW"
do
  OSAGE_CHECK_MOVING_ENTRY=1 node worlds/ville-paris/visit/route/check-recovery-view.mjs "$desc" "$path" "$MANIFEST"
done
node worlds/ville-paris/visit/route/check-recovery-view.mjs "$desc" "$OSAGE_MATCHED_VIEW" "$MANIFEST"
node worlds/ville-paris/visit/route/check-rise-hands.mjs "$OSAGE_RISE_VIEW"
```

At 3.5 m, left/right capsule travel fell in total from 92.38 mm
to 52.06 mm. Left travel changed from 64.88 to 23.08 mm over 18
intervals. Right travel increased from 27.50 to 28.97 mm, with
22 qualifying intervals instead of 26. The fastest centre changed
from the left hand at 5.83 m/s to the right at 4.83 m/s. Require
at least 50 complete intervals, 15 per foot, travel below 35 mm
per foot and peak speed below 5 m/s on this fixture.

The old looks zero and one both select body zero. Include look two
and check that both bodies participate. For every limb use the mesh
draw range, count each referenced vertex once and assign it to the
bone with maximum skin weight. Include descendants. Evaluate deformed
world positions on detailed rise packets. Reject changes of geometry.
For each consecutive 30 Hz pair average horizontal displacement over
vertices at or below 5 mm on both samples, then sum those means.
Exclude held detail and gaps. Speed uses the unweighted centroid of
all selected vertices. This is a geometric proxy with no force
measurement. The qualifying vertices can change across intervals.

| Profile at 3.5 m | Left / right foot travel D-345 (mm) | D-348 (mm) | D-348 contact intervals | Peak hand centroid speed before / after (m/s) |
| --- | ---: | ---: | ---: | ---: |
| Body zero | 73.1 / 48.4 | 34.0 / 49.2 | 19 / 22 | 5.95 / 5.22 |
| Body one | 71.4 / 47.6 | 31.2 / 44.9 | 18 / 21 | 5.75 / 4.06 |

The moving entry check requires 15 intervals and less than 55 mm
per visible foot, hand centroid speeds below 5.5 m/s and penetration
no deeper than 7 mm. The largest residual was 5.3 mm at the second
body's right thumb on tick 53. D-347's [finger clearance](../algorithms/rise-finger-clearance.md)
removed the early 38.0 and 43.8 mm left hand penetrations.
The local 60 Hz check repeats the early tuck 3 m higher, compares
clearances and verifies both arm lengths and the later palm plant.

On the direct 4.7 m export D-348 raised the lowest hand vertices
from −36.4 and −57.0 mm to +0.9 and +3.0 mm. The first body's
right hand still travelled 189 mm across five near-ground intervals.
The second body's right hand had no qualifying interval. Clearance
does not guarantee weight support. These measurements cover the
web presentation on level ground. The native renderer is separate.

## Alternating palm support

Use the D-346 direct 4.7 m export with the same dressed manifest.
Retain the moving entry checks on the two 3.5 m traces.

```sh
OSAGE_CHECK_ALTERNATING=1 node worlds/ville-paris/visit/route/check-recovery-view.mjs "$desc" "$OSAGE_MATCHED_VIEW" "$MANIFEST"
```

D-349 to D-351 use [alternating targets and elbow clearance](../algorithms/rise-finger-clearance.md#alternating-palm-support).
Replay every packet with its original solver tick. For the right
wrist test a redraw, held detail, the next full packet, a new episode
400 ticks later, lost detail, a six tick gap and a 3 m change of
road elevation. Compare resets against a fresh instance. Check
actual attachment against the unanchored wrist at tick 36.

Keep the material point travel metric above. Separately count
consecutive detailed intervals whose lowest palm vertex stays
between −5 and +6 mm at both ends. Only vertices dominated by
the hand bone count toward the palm measurement. For forearms
exclude the hand and fingers. Use the complete visible hand for
travel and speed. Require at least two qualifying intervals for
each of palm proximity and surface travel per hand, less than
5 mm accumulated travel and no penetration deeper than 5 mm.
Require peak centroid speeds below 5 m/s on hands and forearms
and forearm penetration no deeper than 10 mm.

| Body | D-348 left / right travel (mm) | D-351 left / right travel (mm) | D-351 palm intervals per hand | Peak hand speed (m/s) |
| --- | ---: | ---: | ---: | ---: |
| Zero | 124.8 / 189.0 | 0.135 / 0.344 | 4 | 4.28 |
| One | 14.3 / no interval | <0.001 / <0.001 | 3 | 4.25 |

D-348 sampled two left and five right travel intervals on body
zero, one left and none right on body one. D-351 sampled four per
hand on body zero and three per hand on body one. These are short
windows and the sets of vertices differ. The lowest hand was
0.11 mm below the plane. The closest-pole prototype gave a right
forearm peak of 5.92 m/s on body zero. D-351 reduced it to 3.61 m/s.
The worst remaining forearm penetration was 3.03 mm. This establishes
geometric proximity during the replay. It cannot establish that the
hands carry body weight. The separate 3.5 m moving entry still has
19.74 mm right hand travel on body zero.

## Bridge contact shadows

Set `OSAGE_RECOVERY_CITY=1` alongside `OSAGE_RECOVERY_FRAMES` on
the browser replay above. Supply a Grenelle manifest containing the
district actors, roadVehicle, contact and visual. Use the direct 4.7 m
rise with `OSAGE_CHECK_ALTERNATING=1`. The bridge scene and camera
colliders are transformed into the fixture frame using the road normal
under the initial pelvis and the vehicle heading. Reject over 10 mm of
plane deviation at any received centre projected onto the road. This
stages a recorded rise on the bridge without resimulating the impact.

Compare the first, middle and last pictures with the [contact mesh](../algorithms/recovery-shadows.md)
hidden and shown. Require darker pixels and one extra draw per comparison.
The separate silhouette checks disable the district and all contact
ellipses. The elevated calf test checks orientation, height, shrinking
with separation, held detail and suppression of missing detail.

### Direct sun during recovery

Use `OSAGE_RECOVERY_CITY=sun` or `OSAGE_RECOVERY_CITY=sunset` in
the bridge replay. Omit the frames directory to render the district
only at the three checkpoints. The camera, contact probes and skeletal
measurements still run through the whole sequence. The camera test
compares both endpoints and the radius of each segment to the
corresponding packet, including held detail. Cancellation clears the
links. The [solar variant](../algorithms/recovery-sun.md) must darken
more than 20 pixels by at least four red-channel levels at each checkpoint
with the contact mesh still visible. The contact comparison then toggles
only that mesh.

With the tinted contact mesh the low sun trial yielded 2, 0 and 0
darker red samples on the 480 by 270 view. The neutral overlay gave
1,663, 320 and 465. Reject a contact pass that brightens any red sample
by more than one code value. The low sun capsule pass independently
darkened 192, 510 and 690 samples by at least four levels. The
[asphalt probe](../modules/grenelle-road-finish.md) also checks
variant reuse through sun, rain, sunset and day, loss of detail,
restoration of the dry material and a single disposal on abort.

High sun gave 817, 1,668 and 1,862 darker red samples from the
directional test. Contact alone darkened 1,771, 353 and 510 with high
sun and 1,768, 356 and 511 in diffuse day. No checkpoint in the three
presets registered brightening beyond the one-level tolerance.

## Stationary entry

Repeat the moving entry and alternating palm browser commands above.
For each trace replay the final ten Free samples before the first
rise packet. Measure the greatest Euclidean frame displacement of
either wrist or ankle. With fixed local animation on the male rig,
the original five coarse samples per window gave 837.48 mm at
4.7 m and 828.71 mm on both 3.5 m approaches. D-428 yielded zero
coarse samples, 0.985 mm and 0.014 mm respectively (rounded up).

In the district browser draw the same ten samples with the ordinary
animation running. Require less than 2 mm peak travel, less than
1 mm on the held first recovery packet and less than 80 mm on the
next complete packet. Across three looks covering both bodies, the
peaks were 0.992 mm, zero and 68.21 mm respectively (rounded up).
These probes measure joint origins. Skin contacts and speeds retain
their separate checks. The moving fall still falls back to animated
limbs on a stale update. No extra packet, buffer or future frame is
required. Each eligible gap compares seven components and runs the
existing full pose solve instead of the cheaper pelvis path.

## Arm clearance before lift-off

Use the [stationary entry](#stationary-entry) commands and original
packets. Add elbow origins and minimum skinned hand and forearm
heights to the ten approach samples and first two recovery frames.
The first frame holds a Free pair. The second receives a complete
rise. Keep the existing palm and sole checks over the rest of the
rise. Numbers below are worst cases in millimetres across both
profiles. The 3.5 m unobstructed and wall runs agreed.

| Approach | Peak wrist or ankle step on release D-428 → D-429 | Peak elbow step | Lowest hand | Lowest forearm |
| --- | ---: | ---: | ---: | ---: |
| 4.7 m | 49.87 → 11.55 | 125.48 → 7.91 | −42.13 → 3.00 | −31.00 → 9.10 |
| 3.5 m | 68.20 → 23.83 | 208.17 → 7.45 | −51.52 → 4.76 | −26.89 → 11.08 |

Reject release travel at or above 15 mm on direct entry or 30 mm
on moving entry. Reject elbow steps at or above 15 mm and skin
depths exceeding 5 mm. The independent rig controls compare the
same pose without a floor, on a road raised 3 m, airborne, with
the chest inverted, in release mode and with held detail. Verify
unchanged arm segment lengths and repeatability.

The baseline applied clearance on the first complete rise packet.
Applying it earlier adds the existing arm solves on eligible Free
frames. The result is limited to the browser on a level road and
does not measure load, motion during the initial fall, or how the
native skin fits. The curled fingers still follow the gait.

## Ground-plane hand load

D-430 adds a [normal force calculation](../algorithms/rise-hand-load.md)
to the three procedural starts and three matched CC0 starts. Use
the installed assets from the matched recovery trial.

```sh
cargo test -p osage-world-paris --features road-animation --test road_impact -- --include-ignored --nocapture recovery:: clip::
```

Check one point, coincident hands with entirely ambiguous individual
shares, collinear contacts, a triangular support and an overdetermined
square in both orders. Reject points 10 mm outside a line or triangle
even when the forward projection lies inside. On all positive loads
compare the projected torque result with the independently accumulated
sagittal moment. Require agreement within 1e−5 times one plus the
absolute projected coordinate in metres. Mirroring the relaxed drop
must preserve all required ticks and swap the individual bounds to
within 0.001 of total normal load.

The table counts simulation ticks 2–119 of each 120-tick sequence.
Exclude nonpositive loads from all remaining columns. Hand proximity
counts at least one endpoint within the 5 mm band even when the
required pressure lies outside support. Required means a feasible
distribution exists and every such distribution needs hand load.

| Start | Nonpositive | Sagittal pass | Ground-plane pass | Hand proximity | Required |
| --- | ---: | ---: | ---: | ---: | ---: |
| Procedural back | 0 | 11 | 10 | 14 | 9 |
| Procedural prone | 0 | 13 | 13 | 12 | 12 |
| Procedural offset | 0 | 14 | 13 | 12 | 12 |
| CC0 relaxed | 4 | 44 | 24 | 21 | 6 |
| CC0 reflected | 4 | 44 | 24 | 21 | 6 |
| CC0 arms spread | 3 | 55 | 35 | 22 | 8 |

The three CC0 runs each lose 20 sagittal passes under the stricter
test. The relaxed drop requires the right hand at ticks 39–42 and
44–45, with bounds spanning 11.65% to 31.29% across these samples.
At tick 42 the estimate requires about 579 N of 2,856 N through
that hand. The reflected drop requires the left hand instead.

After hand release the relaxed drop requires −809, −350, −89 and
−170 N at ticks 58, 61, 63 and 66. The only witnesses are the right
foot at 58 and the left foot at the other three ticks. The reflected
case swaps feet. The arms-spread case has negative loads at ticks
50, 53 and 56. Inspect foot transfer and vertical timing before
treating the clip as a physically supported trajectory. These results
concern unquantized capsule centres and inferred reactions. Mesh
clearance and the actual force carried by a palm are separate questions.

## Vertical foot transfer

D-431. Repeat the [ground-plane trial](#ground-plane-hand-load)
with OSAGE_RISE_VIEW pointing to a fresh directory. Compare the
matched pose exports before and after the [vertical pass](../algorithms/rise-transfer.md).
Run the server impact_replica crossing tests with the three export
paths and repeat the [moving entry](#moving-entry-and-visible-contacts)
and [alternating palm](#alternating-palm-support) browser checks.

| CC0 start | Edited ticks | Maximum pelvis lowering | Minimum inferred load before → after | Planar passes before → after |
| --- | --- | ---: | ---: | ---: |
| Relaxed | 58, 61, 63, 66 | 1.965 mm | −809 → 36 N | 24 → 24 |
| Reflected | 58, 61, 63, 66 | 1.965 mm | −809 → 36 N | 24 → 24 |
| Arms spread | 50, 53, 56, 59 | 1.287 mm | −483 → 131.5 N | 35 → 35 |

Require positive inferred load on all 118 interior samples per
sequence. The correction changes segment orientation by at most
0.269 degrees on these drops. Every planted foot centre is unchanged.
The first prototype snapped tiny rotations to identity, giving up
to 0.265 mm of anchor error. The normalized half-angle construction
reduced that to about 0.001 mm. Reject anchor errors of 0.01 mm
or more in the matched recovery test.

The server retained 14 matches over 24 transfers and 22 resumptions
by 400 ticks. The three fresh browser replays passed the joint,
hand, forearm, sole and camera checks. The moving entries retained
23.08 and 28.97 mm of capsule travel. The static drops still require
large positive peak loads up to 3,113 N. Most samples fail the
two-axis pressure check. The vertical result does not establish
balance or validate the force distribution of the moving entries.

## Upward acceleration and moment error

D-432 and D-433. Repeat the [vertical trial](#vertical-foot-transfer).
Filter the peak load to positive samples with at least one active
endpoint and only foot witnesses. For all positive samples measure
the [residual moment](../algorithms/rise-hand-load.md) from both floor
coordinates, including zero on feasible samples. Check exterior distance
using a point, collinear contacts and a triangular support.

| CC0 start | Foot peak D-431 → D-432, N | Mean residual, Nm | Peak residual, Nm |
| --- | ---: | ---: | ---: |
| Relaxed | 3113 → 1363 | 208.86 → 205.95 | 1272.02 → 1268.49 |
| Reflected | 3113 → 1363 | 208.85 → 205.94 | 1271.98 → 1268.46 |
| Arms spread | 2665 → 1353 | 206.57 → 201.82 | 2061.91 → 1225.39 |

The two-sided height band reduced the foot peaks by 56% and 49%.
All 118 interior samples retained positive load. The full ground-plane
passes stayed at 24, 24 and 35. The maximum over all supports became
2,856 N at tick 42 on the relaxed and reflected drops. It stayed at
2,883 N at tick 32 with arms spread. Both involve arm support, outside
the foot adjustment. The crossing sweep retained 14 matches and 22
resumptions by 400 ticks over 24 transfers. Both moving entry exports
and the direct entry passed the district browser checks.

## Horizontal foot transfer

D-434. Repeat the [upward acceleration trial](#upward-acceleration-and-moment-error)
using the same installed assets. Compare the [orbital correction](../algorithms/rise-transfer.md)
against D-432 with segment spin included in the independent check.
Require at least 15% lower mean residual per matched start, no larger
peak within rounding, unchanged or higher planar pass counts and
positive loads. Retain the 30% feet-only peak reduction against D-431.

| CC0 start | Mean residual D-432 → D-434, Nm | Peak residual, Nm | Feet-only peak, N |
| --- | ---: | ---: | ---: |
| Relaxed | 205.95 → 148.75 | 1268.49 → 548.53 | 1363 → 1370 |
| Reflected | 205.94 → 148.75 | 1268.46 → 548.67 | 1363 → 1370 |
| Arms spread | 201.82 → 143.49 | 1225.39 → 682.58 | 1353 → 1360 |

The correction changed 63, 63 and 71 samples. Relative to D-432
the largest horizontal shift was 11.30 mm, vertical difference
0.087 mm and link rotation 1.343 degrees. Every planted foot centre
stayed fixed on these starts. The sagittal counts rose from 44 to
47 and 55 to 61. The full planar counts remained 24, 24 and 35
out of 118. Mixed support peaks remained 2,856 and 2,883 N.

The 28-position sweep retained 24 transfers, 14 matches and 22
resumptions by 400 ticks. Fresh 3.5 m and 4.7 m browser replays
passed. At 3.5 m, left and right capsule travel changed from
23.08 and 28.97 mm to 23.27 and 23.73 mm.

A local CPU microbenchmark alternated the three optimized Rust
passes over the same D-430 relaxed trajectory, duplicating the first
exported sample as the fixed starting key. After 30 warm-ups per
variant, 300 measurements per variant gave median times of 17 μs
for D-431, 39 μs for D-432 and 557 μs for D-434. The corresponding
95th percentiles were 28, 59 and 754 μs. This excludes input copying,
clip sampling, collision and rendering. The cost is per candidate
trajectory and can recur on a refused reservation.

## First push with arm support

D-435 compares the same 118 interior samples with D-434. A single
free-leg correction targeting 20 m/s² reduced the relaxed peak to
2,243 N but lost a feasible hand support sample. Limiting the
extra acceleration of adjacent samples and looking ahead to foot
landing preserved the counts. The limits were tuned on these trials.

| Start | Peak N before → after | Minimum N | Planar | Hand needed | Mean missed Nm |
| --- | ---: | ---: | ---: | ---: | ---: |
| Relaxed | 2855.9 → 2386.6 | 117.8 | 24 | 6 | 148.293 |
| Reflected | 2855.9 → 2386.6 | 117.8 | 24 | 6 | 148.293 |
| Arms spread | 2883.0 → 2363.5 | 133.6 | 35 | 8 | 143.331 |

Require at least 15% lower peak and retain the hand and planar
counts. The relaxed pair changes ticks 38–47, arms spread 29–37.
The largest leg turn is 3.824 degrees or less. Planted segment
transforms and the pelvis are unchanged in the exports. Peak
missed moments remain 549 and 683 Nm rounded. Much of the path
still requires forces outside the available support polygon.
These are inferred loads, with no measured human force reference.

Repeating the isolated timing above with alternating D-434 and
D-435 on the relaxed export gave 475 and 510 μs median, 979 and
1040 μs at p95 during other test activity. The 28 crossing trials
retain 24 transfers, 14 matches and 22 resumptions. The direct,
moving-entry and wall browser replays passed.

## Last palm plant

D-436 extends [limb reconstruction](../algorithms/rise-transfer.md#limb-reconstruction)
to the arm holding the last palm plant. Replay the same matched
starts as D-435. Measure the largest missed moment on samples with
either hand within 5 mm of the road, plus the worst across all
samples including the transitions. Require at least 35% and 15%
reductions respectively. Retain the existing normal load, planar
support and hand requirement checks.

A segment alone left three-point samples uncorrected. On the
relaxed export it raised the peak to 652 Nm just before one end
of the palm lifted. Including the triangle lowered the peak to
369 Nm at the last forearm contact. Restricting translation to
1.6 mm immediately after that contact shares the error across
the transition. The limit was selected on these exports.

| Start | Peak with hand Nm before → after | Overall peak Nm | Mean Nm | Planar samples |
| --- | ---: | ---: | ---: | ---: |
| Relaxed | 548.530 → 311.345 | 360.204 | 139.464 | 24/118 |
| Reflected | 548.665 → 311.347 | 360.202 | 139.464 | 24/118 |
| Arms spread | 682.582 → 241.181 | 359.758 | 134.044 | 35/118 |

The remaining peaks occur at ticks 82 and 77 on foot support.
The planar counts are unchanged. Comparing the D-435 and D-436
exports gives identical contact sets and transforms at all active
segments. The relaxed pair changes ticks 49–73, arms spread 40–65.
Pelvis displacements relative to D-435 stay below 10.2 mm.
The crossing sweep retains 24 transfers, 14 matches and 22
resumptions over 28 positions. All three browser replays passed.

The alternating isolated benchmark above measured D-435 and D-436
medians of 583 and 690 μs during a build and 987 and 1198 μs
in a separate run. Budget about 20% more for this correction stage
on these runs. This comparison excludes rendering and collision.

## Trailing foot release

D-437 compares [stance extension](../algorithms/rise-transfer.md#final-stance)
against D-436. Measure the largest missed moment on samples with
at least one foot and no other contact. Require a 15% reduction
there and a 10% reduction in mean missed moment across the whole
rise. Keep the existing planar counts, normal force, hand support,
plant travel and anchor checks.

On the relaxed export, holding the trailing foot longer with only
an eased release left 343 Nm of peak error. A 40 mm pelvis shift
ending at landing moved the peak to tick 92 and raised it to
365 Nm. Returning to the original pelvis trajectory over the
remaining rise spreads that deceleration. With a 55 mm excursion
and the original swing, the mean was 129 Nm. The retained version
also delays the swing and lifts the foot before horizontal travel.
The 65 mm excursion and 32 mm clearance arch were chosen on these
replays. This comparison does not establish a general optimum.

| Start | Foot-only peak Nm before → after | Mean Nm before → after | Double support samples before → after |
| --- | ---: | ---: | ---: |
| Relaxed | 360.204 → 291.623 | 139.464 → 123.272 | 24 → 44 |
| Reflected | 360.202 → 291.637 | 139.464 → 123.273 | 24 → 44 |
| Arms spread | 359.758 → 295.487 | 134.044 → 115.401 | 28 → 52 |

Comparing all 120 exported poses preserves every prior contact
transform and the endpoint. Maximum pelvis change is 61.4 mm
rounded up. The largest rear foot step from tick 59 onwards falls
from 61.1 to 46.6 mm relaxed and from 54.4 to 45.5 mm arms spread.
Planar counts remain 24, 24 and 35. Sagittal counts move from 49
to 48 for the relaxed pair and from 62 to 63 for arms spread.
Foot-only normal force peaks rise slightly to 1371 and 1384 N.

At 60 Hz accumulated horizontal plant travel remains 16.9 mm per
foot for the relaxed pair and 17.3 mm for arms spread. On the
30 Hz direct replay travel changes from 26.9 and 21.5 mm to 26.1
and 26.2 mm, below the 35 mm gate. Maximum segment speed remains
4.10 m/s. All three browser replays passed. The crossing sweep
retains 24 transfers, 14 matches and 22 resumptions in 28 cases.

The alternating isolated benchmark on the relaxed export measured
591 and 752 μs median, 687 and 887 μs at p95 for D-436 and D-437.
Full joint limits and human force measurements remain open.

## Joint limits through the rise

D-438 adds an angular replay to the matched standing endpoint test.
For each of 120 samples and all 14 child joints remove bind rotations,
form the relative rotation in joint coordinates and choose the
quaternion with nonnegative scalar component. Compare twice the
arcsine of each vector component with its signed range, matching
the animation projector. Separately run the road impact hinge
check, which combines off-axis swing and signed twist excess.
Require both maxima within 5° over the full matched rise. This is
a regression target on the authored path. The Q12 settled-body
test remains separate.

D-437 produced 32 relaxed and 36 arms-spread samples with a knee
component more than 5° out of range. Rolling the links alone
aligned the hinges but increased peak ankle Y excess from 5.9°
and 7.1° to 9.7° and 10.7°. [Knee steering](../algorithms/rise-hinge.md)
uses the remaining degree of freedom about the hip-to-ankle line.
Applying this during every local sweep raised the relaxed palm
moment peak to 337 Nm. Restrict steering to the stance edit.

| Start | Peak component excess before → after | Hinge error before → after | Largest remaining excess |
| --- | ---: | ---: | --- |
| Relaxed | 9.9972° → 1.3543° | 10.34743° → 0.00117° | Right ankle Z, tick 96 |
| Reflected | 9.9973° → 1.3543° | 10.34751° → 0.00107° | Left ankle Z, tick 96 |
| Arms spread | 11.5728° → 1.3975° | 12.19568° → 0.00144° | Right ankle Y, tick 44 |

Comparing exports preserves contact sets and all transforms of
segments in contact. Pelvis change stays below 0.49 mm. Planar
counts remain 24, 24 and 35. Mean missed moments are 122.562,
122.563 and 114.643 Nm. The relaxed palm peak rises from 311.345
to 311.423 Nm. The 28 crossings retain 24 transfers, 14 matches
and 22 resumptions. All three browser replays passed.

The alternating isolated benchmark on the relaxed export gave
D-437 and D-438 medians of 779 and 1068 μs during a browser run,
1474 and 2009 μs on a repeat. The stage costs about 37% more
in these runs. The component and hinge gates cover direct matched
starts only. They do not certify every blended entry or the
procedural fallback.

## Procedural and moving entry joints

D-439 shares the [joint replay](#joint-limits-through-the-rise)
between the road impact and regional tests. Use all 120 frames for
each local trajectory, including the unmatched prone trial. For
each blended crossing, compare both the procedural control and
the optional clip with the same 5° gates. Decode normalized
orientations from the signed 16-bit fields of the 14 limb records
and use the root quaternion from the same walker and solver tick.
Check every synchronized rise packet, including the prefix. The
existing bridge test requires at least 50 packets per trial and
checks repeated phase ticks and motion continuity. This does not
cover absent packets or intermediate 60 Hz simulation frames.

Before the change the back push exceeded the left shoulder X limit
by 23.428° at tick 38. The [arm pole bias](../algorithms/grounded-rise.md)
adds one cubic fade per active back-push tick and a scalar correction
to the existing twist on each side. A 0.65 rad bias fading through
tick 65 left nine planar samples and eight requiring hand support.
Ending at tick 60 was selected on this trial to retain ten and nine
respectively. Both counts are now regression checks.

Across the back, prone and offset exports the largest component
excess is 0.0014° and the largest hinge error is 0.00165°.
Back pressure retains 10 planar samples including 9 requiring
hand support. Mean missed moment changes from 89.875 to 90.003 Nm
and the peak from 665.419 to 626.916 Nm. Minimum load increases
from 302.3 to 302.5 N, maximum from 3033.4 to 3042.3 N.

During the fixed interval the distal hand cap drifts under 1 μm.
Cumulative horizontal travel of each hand centre in contact
increases from about 15.6 to 19.6 mm as it turns around the cap.
The 25 mm limit still holds. In the skin replay the worst back
hand heights range from −1.97 to 4.67 mm over the two models,
three animation inputs and the raw and quantized poses.

Across 13 moving-entry positions and both library settings the
regional test inspected 1,537 synchronized samples. The largest
component excess was 2.9149° at the left shoulder at z = 3.4 m
and the worst hinge error was 2.43541° at z = 4.9 m with the
library enabled. All three browser replays passed. The full
28-position sweep retained 24 transfers, 14 matches and 22
resumptions by the observation deadline.

## Seated foot touchdown

D-440 compares the D-439 assisted back rise with the same landing.
Previously the feet were 7.4 mm off the road at tick 48. A short
hip correction starting there reduced the normal peak but could
increase the necessary load on the hands. A separate torso bias
raised the missed moment at release. The retained leg correction
begins two ticks earlier. The amplitude and knee compensation were
selected on this trial. It adds scalar arithmetic and one extra
quaternion product per leg link on five frames.

| Metric | D-439 | D-440 |
| --- | ---: | ---: |
| Peak inferred normal load | 3042.3 N | 2048.3 N |
| Peak minimum combined hand load on feasible samples | 2202 N | 1751.8 N |
| Planar samples out of 118 | 10 | 13 |
| Samples requiring hands | 9 | 12 |
| Mean missed moment | 90.003 Nm | 88.319 Nm |
| Worst missed moment | 626.916 Nm | 626.916 Nm |
| Seated horizontal travel | 0.12 mm | 1.56 mm |

Require at least 15% lower peaks for both loads and feasible
hand support throughout ticks 48–52. The minimum over reaction
distributions is conditional on the support polygon. It is not a
measured wrist force. At tick 50 the hands still need at least
99.7% of the normal load. Horizontal foot travel remains below
0.03 mm and the fixed hand cap drift below 1 μm.

The [earlier flexion replay](#human-reference-review-2026-12-17)
expected simultaneous maxima at tick 48. The new motion begins
extending the hips before the seated key. Check peak hip flexion
of 90° first at tick 35 and knee flexion of 124.883° at tick 49
on both legs. Retain the joint stops, distinct crouch, and rounding
error under 0.01°. Check the hip reversal around tick 49. Adding
1° around world X to the left calf at tick 48 in a separate copy
produced 125.56° projected flexion and failed the test.

The two skin models and three browser replays passed. The crossing
sweep retained 24 transfers, 14 matches and 22 resumptions. The
1,537 synchronized samples had component and hinge errors below
2.92° and 2.44° respectively.

## Rear support and visible reach

D-441 to D-443 use the D-440 back replay. Spine flexion alone
left over 97% minimum combined hand share in the trial. A 460 mm
rear plant with 2.5° added flexion brought the maximum across
ticks 48–52 below 90% in the isolated replay. The crossing sweep
lost the moving match at 3.5 m and retained only 13 matches.
A forward wrist offset of 90 mm still left a 12.2 mm skin gap.

With 400 mm depth and 3° flexion the minimum shares are 79.21%,
73.08%, 95.30%, 93.42% and 94.60%. Guard all five against 96%.
The 90% goal remains open. Compare on the same road at 60 Hz.

| Metric | D-440 | D-443 |
| --- | ---: | ---: |
| Peak normal load | 2048.3 N | 1979.6 N |
| Peak minimum hand load on feasible samples | 1751.8 N | 1592.1 N |
| Feasible planar samples out of 118 | 13 | 16 |
| Samples requiring hands | 12 | 13 |
| Mean missed moment | 88.319 Nm | 87.124 Nm |
| Worst missed moment | 626.916 Nm | 500.316 Nm |

The worst miss moves to tick 83. Most of the motion still lacks
a feasible planar reaction. These are inverse dynamics estimates
conditional on the geometry and sampling rate. The extra spine
rotation runs on 21 ticks. The shorter mesh adds a shoulder
coordinate conversion on each side during the push. Test zero
horizontal shift and 0 or 12 mm of downward shift at tick 51.
The worst penetration was 2.10 mm and the largest planted gap
3.66 mm across the two meshes, three gaits and rounded packets.
Wrist travel stayed below 1 μm through tick 51 on raw frames.
The direct, moving and wall browser replays passed in SwiftShader.
The crossing sweep retained 24 transfers, 14 matches and 22 resumptions.

## Approaching chassis during recovery

The [D-450 checks](quadruped-side.md#moving-hull-forecast)
start a supine body at 9 m. All three cases reach rest at tick
173 without a hit. At 1.6 m/s towards the actor, the car is
still 4.37 m from the pelvis when the forecast rejects the rise
before reservation. A stationary car and one receding at 1.6 m/s
allow recovery. The crossing replay retained 24 transfers,
14 clip matches and 22 walk resumptions.

## First steps after cooldown

D-451. Replay the fixed crossing with the local CC0 assets and
the opposite heading with a synthetic route.

```sh
cargo test --offline -p osage-world-paris --features road-animation --test road_impact fixed_patrol_crosses -- --ignored --nocapture
cargo test --offline -p osage-world-paris --features road-animation --lib recovered_patrol_turns
```

Record the server transform every two simulation ticks. The first
33.3 ms used to cover 46.67 mm with a 35.515° turn. With the
[restart](../algorithms/patrol-restart.md), the first displacement
is 7.50 mm and the turn is 8°. The first six interval speeds are
0.225, 0.525, 0.825, 1.125, 1.375 and 1.400 m/s. Progress at one
second is 1.3025 m. Require the original endpoint and return leg.
For a half turn check zero travel while facing backwards, bounded
turn and speed growth, then normal walking within a second.
These measurements concern the actor root. They do not measure
foot slip or client interpolation.

The old server check demanded 0.30 m along X within 15 regional
ticks of removing the physical pose. At 4.7 m the walker is still
turning then. Count a stationary interval only if both horizontal
coordinates match and the SDK sees 8° ± 0.02° of rotation. Allow
at most 17 consecutive intervals at the start. Require exactly
16 for the direct clip and one for the 3.5 m blended clip. Keep
the 0.30 m requirement for the next 15 ticks. Observed gains were
0.422 and 0.468 m respectively. The procedural replay turned
for two intervals and advanced 0.459 m. Retain the independent
wall clearance and return checks. The crossing grid still saw
24 transfers, 14 matches and 22 resumptions by tick 400.

```sh
cargo test --offline -p osage-paris-server --features road-animation --test impact_replica -- --include-ignored --nocapture crossing_ visit_driver_transfers recovery_beside stopped_car
```

## Level pivot comparison

D-452. Run the synthetic 30 Hz turn in Chromium with the populated
city manifest. An optional second argument names an existing folder
for 68 PNG frames from the two mixer comparisons.

```sh
node worlds/ville-paris/visit/route/check-recovery-pivot.mjs "$MANIFEST"
```

Compare idle and [alternating support](../algorithms/recovery-pivot.md)
for two models, both yaw signs and both pose samplers. A root-only
cooldown arms the correction. Drive 16 increments of 8° from rest.
Measure horizontal distance for the same skinned point below 12 mm
on consecutive observations. Require a supported shoe every frame,
a lift over 25 mm for each foot, penetration below 1 mm and at least
75% reduction in peak slip in every pair.

Peak slip went from 54.85 mm to below 0.001 mm. Peak penetration
fell from 8.80 mm rounded up to zero. Each foot cleared 25 mm
on six frames. Peak point travel including swing was 122.38 mm
rounded up, down from 150.74 mm with cubic easing. Across the next
18 samples the largest point step was 230.05 mm during walking
and 52.39 mm on a stalled feed. Require release in both cases.
These are sampled positions on a level plane. The replay does not
cover the full physical transition, uneven ground or dynamic balance.

## Lateral pivot pressure

D-453 adds a second origin at (−18, 1.35, 27) m with an initial
heading offset of 0.41 radians against the turn to exercise angular
wraparound. Run the [same replay](#level-pivot-comparison). Sample
the final pelvis and the vertices of each rendered shoe. Project
the point-mass pressure estimate onto the instantaneous lateral
axis using the actual height above the landing and the centred
second difference of pelvis position. Measure distance outside the
interval spanned by vertices less than 12 mm above the floor.

For the original eight fitted runs, D-452 missed by a mean 186.58 mm
and a maximum 302.30 mm rounded up over 96 single-support samples.
Solving each swing independently removed those misses but introduced
a 263.88 mm peak at double support. The [paired plan](../algorithms/pivot-pressure.md)
kept the estimate inside the measured interval for 192 single and
48 double supports including the shifted runs. Peak pelvis travel per
sample rose from 12.60 to 17.52 mm rounded up. Require less than
19 mm travel and less than 1 mm pressure miss on every fitted run.
The two endpoint frames lack a centred difference. The test makes
no claim about longitudinal pressure or full-body dynamics.

## Rendered pivot pressure

D-454 through D-457 used the [original 32 browser runs](#lateral-pivot-pressure).
The current export includes [additional idle phases](#pivot-pressure-at-different-idle-phases).
Export positions relative to the landing. Each fitted run supplies 17 poses. Use the 15 samples with neighbours.
The Rust test uses the [15-part inverse binding and trunk fit](../algorithms/pivot-trunk.md).

```sh
export OSAGE_PIVOT_RIG="$OUT/pivot.json"
node worlds/ville-paris/visit/route/check-recovery-pivot.mjs "$MANIFEST"
cargo test --offline -p osage-world-paris --features road-animation --test road_impact pressure:: -- --include-ignored --nocapture
```

For a new fit, keep the validation file and export calibration separately.

```sh
OSAGE_PIVOT_RIG="$OUT/cal.json" node worlds/ville-paris/visit/route/check-recovery-pivot.mjs "$MANIFEST" --calibrate
OSAGE_PIVOT_CALIBRATION="$OUT/cal.json" cargo test --offline -p osage-world-paris --features road-animation --test road_impact rendered_pivot_pressure -- --ignored --nocapture
```

The test prints root-relative postures in metres and fitted X,Z pairs
in radians per look and sign. Multiply the angles by one million,
round and prepend a zero pair for each table in cygnes-legs.js.
Float conversion after undoing the tilt can vary the last digits.
Check the replay after any change. Compare the hull distance with
normal-share enumeration for duplicate points, collinear contacts,
interior points and exterior projections on a 13 × 13 grid.

| Display | Positive load | Lateral passes | Planar passes | Mean miss | Peak miss |
| --- | ---: | ---: | ---: | ---: | ---: |
| D-453 pelvis only | 240 | 76 | 0 | 318.01 mm | 741.92 mm |
| D-455 two steps | 240 | 156 | 4 | 188.70 mm | 330.87 mm |
| D-456 four steps | 240 | 120 | 32 | 106.93 mm | 275.63 mm |
| D-457 four steps, wider range | 240 | 152 | 64 | 60.91 mm | 186.53 mm |

For D-457 the normal load was 519.4–1239.6 N. Peak head and
hand travel per observation were 40.38 and 69.79 mm. With the
mixer at the origin the training body had mean misses of 43.3
and 61.2 mm for negative and positive yaw. The held-out body had
66.6 and 70.2 mm with three planar passes per direction out of 15.
Require at least three passes and half the control mean or less
in every trial. The 240 samples include repeated views and origins.
The 176 remaining planar misses preclude a balance claim.

## Pivot pressure at different idle phases

Use the [rendered pivot commands](#rendered-pivot-pressure) with a
fresh export. Six looks, two signs, two samplers, two origins and
two treatments give 96 browser runs. The 48 fitted runs each have
15 interior pressure samples. The optional PNG export still records
only the two original looks with positive yaw and the mixer at the
origin. Keep the two original looks as a separate regression set.

| Fit on the original 240 samples | Planar passes | Mean miss | Peak miss |
| --- | ---: | ---: | ---: |
| D-457 mean sole point | 64 | 60.91 mm | 186.53 mm |
| D-458 inset projection | 56 | 32.62 mm | 139.26 mm |
| D-459 wider range, shared curve | 122 | 18.42 mm | 122.99 mm |
| D-460 per-body curves | 136 | 13.02 mm | 118.78 mm |

D-458 failed the three-pass floor for one direction on look 6.
D-459 passed that set, but the wider replay found two passes on
look 8 with positive yaw. D-460 fits look 0 for the first body
and look 5 for the second. Both models now supply calibration data.
Looks 1, 3, 6 and 8 start the idle clip at other phases. The
additional origins and samplers do not constitute new body shapes.

| Evaluation | Shared curve D-459 | Per-body curves D-460 |
| --- | ---: | ---: |
| Unseen phases, planar passes | 130/480 | 172/480 |
| Unseen phases, mean miss | 31.16 mm | 23.46 mm |
| All phases, planar passes | 254/720 | 320/720 |
| All phases, mean miss | 24.81 mm | 16.59 mm |

D-460 retained positive loads of 483.1 to 1286.2 N. Peak head and
hand steps were 43.78 and 72.10 mm. Require at least 132 original
and 168 unseen passes, 312 total and at least three in every trial.
The 400 remaining misses include 308 on unseen phases. The reference
test cannot establish balance during a real, interrupted turn.

## Pivot pressure with posture matching

Use the [same replay](#rendered-pivot-pressure). D-461 and D-462
fit eight postures across two bodies. The four unseen starts remain
outside the fit. D-462 changes the polygon scale, angle penalty
and component bound together, so the individual effects are unknown.

| Measure | D-460 | D-461 | D-462 |
| --- | ---: | ---: | ---: |
| Unseen passes of 480 | 172 | 124 | 380 |
| Unseen mean miss (mm) | 23.46 | 13.83 | 3.18 |
| Unseen peak miss (mm) | 118.78 | 63.76 | 39.30 |
| Original passes of 240 | 136 | 100 | 228 |
| All passes of 720 | 320 | 260 | 616 |
| Mean miss (mm) | 16.59 | 10.24 | 2.12 |
| Peak head step (mm) | 43.78 | 40.92 | 48.24 |
| Peak hand step (mm) | 72.10 | 71.58 | 74.18 |

D-462 kept all normal loads positive (471.5 to 1310.5 N). Require
at least nine passes per trial, 220 original, 370 unseen, 600 total
and 690 lateral. Limit the original, unseen, overall and worst misses
to 2, 4, 3 and 45 mm respectively. Retain the 50 and 80 mm head
and hand travel limits. The remaining 104 misses and small head
travel margin warrant checking other speeds before extending the fit.

## Pivot pressure between fitted poses

Run the [30 Hz replay](#rendered-pivot-pressure) first and keep
OSAGE_PIVOT_RIG set to the 30 Hz file. Double only the pivot cadence.
Advance 4° per draw for 32 intervals. Retain the 30 Hz release sequence.

```sh
export OSAGE_PIVOT_DENSE="$OUT/pivot60.json"
OSAGE_PIVOT_RIG="$OSAGE_PIVOT_DENSE" node worlds/ville-paris/visit/route/check-recovery-pivot.mjs "$MANIFEST" --60hz
cargo test --offline -p osage-world-paris --features road-animation --test road_impact pressure:: -- --include-ignored --nocapture
```

For calibration use the same commands with --calibrate --60hz and
a separate cal60.json as the browser destination. Set
OSAGE_PIVOT_CALIBRATION to that file for the Rust command. Do this
after installing the 30 Hz tables. Keep the 30 Hz postures and add
the four new positions. Each mid row gives 16 X,Z pairs in radians.
Convert to integer microradians without prepending a zero pair.

At 60 Hz each original interior knot has two new neighbours, so
even the acceleration at a knot changes. The first idle draw also
changes the measured starting posture by up to 2.36 mm in the
nine-coordinate metric. Results below include all 48 trials.

| Fit | Midpoints of 768 | Knots of 720 | Midpoint mean / peak (mm) | Knot mean / peak (mm) |
| --- | ---: | ---: | ---: | ---: |
| D-463 cubic baseline | 180 | 166 | 270.89 / 1182.91 | 172.07 / 648.12 |
| D-464 bounded midpoints | 492 | 496 | 28.38 / 1536.59 | 9.47 / 107.72 |
| D-465 wider bounds | 556 | 540 | 19.24 / 1536.92 | 5.44 / 107.72 |
| D-466 separate correction | 528 | 548 | 14.84 / 832.87 | 6.37 / 104.64 |
| D-467 separate entry poses | 484 | 528 | 22.21 / 837.47 | 12.18 / 161.50 |

Keep D-466. It trades 20 passes against D-465 for a smaller peak
and meets both groups' baseline targets. Loads span 172.3 to
2376.5 N. Head and hand steps peak at 25.44 and 37.67 mm. Require
all loads positive and steps under 28 and 40 mm. The shoe tests
retain contact and release checks. The pelvis-only pressure gate
is specific to the original 30 Hz plan. The 60 Hz pressure gate
uses the full segment estimate. The remaining 412 misses include
large excursions. Neither cadence establishes uninterrupted balance.

## Extension reserve during the pivot

Use the [two-cadence replay](#pivot-pressure-between-fitted-poses).
D-468 borrows the running and braking knee reserve at a smaller
amplitude. The comparison uses the same looks, origins, turn angles,
samplers, contact threshold and release ramps.

| Measure | D-466 | Reserve only | Reserve and refit |
| --- | ---: | ---: | ---: |
| 30 Hz planar passes of 720 | 616 | 526 | 656 |
| 30 Hz mean / peak miss (mm) | 2.12 / 39.30 | 5.28 / 103.03 | 1.30 / 31.75 |
| 60 Hz midpoint passes of 768 | 528 | 448 | 552 |
| 60 Hz midpoint mean / peak miss (mm) | 14.84 / 832.87 | 15.37 / 302.84 | 5.69 / 159.53 |
| 60 Hz knot passes of 720 | 548 | 492 | 548 |
| 60 Hz knot mean / peak miss (mm) | 6.37 / 104.64 | 11.60 / 301.03 | 5.40 / 103.04 |
| 60 Hz normal force (N) | 172–2377 | 481–1761 | 481–1752 |
| 60 Hz peak absolute vertical pelvis acceleration (m/s²) | 14.95 | 0.79 | 0.79 |

At 60 Hz require peak absolute vertical pelvis acceleration below
1 m/s². Use the pelvis capsule centre and the same three-frame
second difference as the force estimate. Bound the total normal
force between 450 and 1800 N. Require 540 passes in each group,
mean miss below 7 mm and peaks below 170 mm at midpoints and 120 mm
at knots. Head and hand steps peak at 24.99 and 37.43 mm.
At 30 Hz require at least 645 passes overall and 405 on unseen
phases. The fitted run reaches 416 of 480 on those phases.
The check excludes entry and exit accelerations. It does not cover
other speeds. The 388 misses at 60 Hz still preclude a balance claim.

To inspect the third landing on look 8, pass an existing output
directory after --60hz. The browser writes 33 PNGs from the positive
turn at the origin with the mixer. Compare pelvis height relative
to the first sample, since the reserve also changes absolute height.

To regenerate the two sets of coefficients, save the Rust calibration
output for the [30 Hz fit](#rendered-pivot-pressure) as knots.log.
The command below emits a replacement for the pivotCurves declaration
in cygnes-legs.js. Apply this first block before exporting the
[60 Hz calibration](#pivot-pressure-between-fitted-poses). The first
pass retains the existing intermediate entries. Save the second
Rust output as midpoints.log and apply the complete block. Repeat
both browser validation runs after the update.

```sh
check=worlds/ville-paris/visit/route/check-recovery-pivot.mjs
node "$check" --tables "$OUT/knots.log" > "$OUT/knots.js"
# After installing the knots and fitting the intermediate poses
node "$check" --tables "$OUT/knots.log" "$OUT/midpoints.log" > "$OUT/curves.js"
```

## Unloading the palms on the back rise

Compare the [timed angular correction](../algorithms/grounded-rise.md#timed-palm-unloading)
with [D-443](#rear-support-and-visible-reach) on the same level-road
back drop. Export the three skin fixtures and run the physical gates.

```sh
export OSAGE_RISE_VIEW="$OUT/back"
cargo test --offline -p osage-world-paris --features road-animation --test road_impact -- --include-ignored --nocapture recovery::both_sides recovery::offset_animated_drop recovery::back_push
node worlds/ville-paris/visit/route/check-rise-hands.mjs "$OSAGE_RISE_VIEW"
```

D-469 and D-470 retimed or augmented the broad lean. The best
preliminary results still needed 94.55% and 90.58% minimum combined
hand share respectively. D-471 varied angular acceleration directly
and reached 89.30%, but left an 18.01 mm skin gap at tick 53.
D-472 and D-473 explored reducing the broad bend and changing the
displayed wrist target. The latter still missed by 13.67 mm. D-474
retains the original wrist target and offsets the shoulder through
a separate pitch bias. The bias fades from tick 56 through 82.
An earlier trial left only 4.77° of trunk lean at tick 64. The
retained motion reaches 5.18° and preserves the 5° gate.

| Measure | D-443 | D-474 |
| --- | ---: | ---: |
| Highest minimum combined hand share, ticks 48–52 | 95.30% | 89.31% |
| Peak minimum combined hand load on feasible samples | 1592.1 N | 1525.5 N |
| Peak inferred normal load | 1979.6 N | 1963.4 N |
| Planar passes out of 118 | 16 | 17 |
| Samples requiring hands | 13 | 13 |
| Mean missed moment | 87.124 Nm | 87.482 Nm |
| Worst missed moment | 500.316 Nm | 500.316 Nm |

The five lower bounds are 79.88%, 74.11%, 89.31%, 87.74% and
87.55%. A distribution requiring less than 90% on the hands exists
at each of those instants. Other feasible distributions can exceed
90%. No wrist force was measured. The mean missed moment increased
slightly and 101 samples still lack planar support. The separate
bias and speed correction add one spine quaternion product over
53 frames and no additional contact queries. The crossing replay
retained 24 transfers, 14 matches and 22 walk resumptions.

## Visible seated contact

Use the [back rise commands](#unloading-the-palms-on-the-back-rise).
The [seated skin fit](../algorithms/rise-seat.md) is a display
correction. Check both local Quaternius bodies over 66 frames,
including a 3 m vertically translated, quantized and held packet
sequence. Compare the lowest drawn pelvis or thigh vertex through
tick 48 with the floor. Bound deviations by 5 mm. Compare with
the uncorrected skeleton and verify that the pelvis position stays
fixed and each skeleton restores its original inverse bind array.
Limit the largest change of seat height through lift-off to 32 mm.

On the bind replay the largest uncorrected seated gap was 36.53 mm
on the taller body and 19.62 mm on the shorter. Both residuals were
below 0.001 mm with D-475 and D-476. Peak changes through lift-off
were 27.96 and 22.93 mm. The three gait replays kept the wrist
drift below 1 µm and visible hand height between −2.09 and 3.44 mm
during the plant. In a separate idle inspection, the calf still
penetrated by up to 23.75 mm at the first frame.

Two alternating runs per method measured the median of 16 batches
of 48 poses after four warm-up batches, including apply, world
matrix update and restore, with concurrent test activity. Direct
Three.js vertex sampling took 363–807 µs per pose. Cached vertical
skinning took 156–495 µs. This excludes the first binding scan and
GPU work. The measurements do not establish a frame budget.

D-477 adds the settled frame in `back-start.json`. Regenerate the
trial files together. Inspect drawn calf, foot and toe vertices on
each side from free mode through tick 24. Repeat with translated
held packets. Require less than 5 mm of penetration and less than
5 mm of change in minimum height at the transition. Verify calf,
foot and toe joint matrices against the uncorrected packet and
restore every bind array. Check that a clear leg stays unchanged.

Peak penetration fell from 25.11 and 14.27 mm to below 0.001 mm
on both bodies. The largest initial height changes were 1.21 and
2.29 mm. Alternating D-476 and D-477 on the first 48 poses after
eight warm-up batches gave median batch times per pose over 40
batches of 143 to 309 µs on the taller mesh and 129 to 167 µs on
the shorter. These local CPU timings include world matrix updates
and restoration. They exclude binding setup and drawing.

## Balance through the crouch

Repeat the [hand load commands](#unloading-the-palms-on-the-back-rise)
on the level back rise. D-478 fits the [spine pitch](../algorithms/grounded-rise.md#balance-through-the-crouch)
on this replay. Compare against D-474 with the same mass, spin,
5 mm contact band and 118 central differences. Screen candidate
controls against both transfer intervals, joint range and forward
lean. Vary individual and adjacent spline controls in blocks of
one, two, four or seven, down to 1/16 degree steps. Search the
release coefficients separately and repeat the block search.
Use the full engine for the retained path.

| Level back rise | D-474 | D-478 |
| --- | ---: | ---: |
| Planar support samples | 17 | 22 |
| Mean missed moment | 87.482 Nm | 76.552 Nm |
| Worst missed moment | 500.316 Nm at 83 | 352.523 Nm at 55 |
| Foot-only peak load | 1328.5 N | 1461.9 N |
| Minimum normal load | 304.0 N | 301.7 N |
| Peak minimum hand load | 1525.5 N | 1525.5 N |
| Mean rigid pressure miss, ticks 49–84 | 223.8 mm | 186.8 mm |
| Peak rigid pressure miss, ticks 49–84 | 623.8 mm | 643.4 mm |

Require at least 21 planar samples, mean missed moment below 78 Nm
and peak below 360 Nm. Preserve the earlier pressure, hand share
and reach checks. The fixed pitch improves both missed moment
measures but increases peak foot-only load by about 10%. An offline
variant limiting this load to 1327.1 N reached 22 supported samples
with a mean miss of 81.08 Nm, above the 80 Nm design target.
The static transfer miss also rose from 171.6 to 174.8 mm. This
trial leaves 96 samples outside planar support. The forces are
inferred from motion, with no measured participant loads or
independent validation of the fit on different bodies.

## Heel support during extension

Repeat the [hand load commands](#unloading-the-palms-on-the-back-rise)
on the level back rise. D-479 adds a second ankle roll on the
[preferred assisted path](../algorithms/grounded-rise.md#transfer-from-the-back).
Check both ankle stops through tick 120. Require the higher cap
of each foot to clear the floor by less than 2 mm at ticks 96–107
as well as 50–66. Keep the 0.1 mm horizontal foot centre bound.
Require at least 39 planar samples, mean missed moment below
76.5 Nm and a positive foot-only peak below 1328.5 N.

| Level back rise | D-478 | D-479 |
| --- | ---: | ---: |
| Planar support samples | 22 | 40 |
| Mean missed moment | 76.552 Nm | 74.328 Nm |
| Worst missed moment at tick 55 | 352.523 Nm | 352.523 Nm |
| Foot-only peak load | 1461.9 N | 1302.6 N |
| Minimum normal load | 301.7 N | 313.6 N |
| Static mean miss, ticks 85–119 | 94.0 mm | 48.5 mm |
| Rigid mean miss, ticks 85–119 | 90.8 mm | 80.9 mm |
| Rigid peak miss, ticks 85–119 | 312.7 mm | 314.9 mm |

The first smoothstep trial held the roll through tick 110. Its
foot-only peak was 1289.1 N but its rigid peak miss was 402.6 mm
during extension. Start releasing at tick 107 and refit the last
five trunk controls with a small backward pitch during the final
20 ticks. The remaining peak miss during extension exceeds D-478
by 2.2 mm. The level trial still lacks planar support at 78 samples.
The largest minimum hand load remains 1525.5 N. This is a fit to one
start, with two more ankle rotations per affected pose and no
additional contact queries.

On the same new motion the previous web mapping stopped correcting
sole slope at tick 84. On the idle replay this left 26.81 and
21.11 mm penetration on the taller and shorter meshes. Extend
the existing correction until the standing handoff and check the
held packet at tick 100. Over both bodies and the three gait clips,
including rounded packets, the sole heights span −1.28 to +0.82 mm
during support and ball joint drift stays below 1.32 mm. Check
that tick 120 and cooldown still yield identical leg transforms.

## Release under load

Run the [back rise commands](#unloading-the-palms-on-the-back-rise)
on the level start. D-480 changes the [release ramps](../algorithms/grounded-rise.md#release-under-load)
and the [short arm placement](../algorithms/rise-finger-clearance.md#last-paired-support).
Compare normal force bounds over the unchanged 5 mm contact band.
Require both ticks 53 and 54 in the feasible hand samples, at
least 41 planar samples and missed moments below 74 Nm on average
and 315 Nm at peak. Retain the earlier 90% hand share gate over
ticks 48–52. Check the lowest drawn hand vertex and arm lengths
through tick 54 and replay that tick as held detail.

| Level back rise | D-479 | D-480 |
| --- | ---: | ---: |
| Planar samples | 40 | 41 |
| Mean missed moment | 74.328 Nm | 73.068 Nm |
| Worst missed moment | 352.523 Nm at 55 | 310.550 Nm at 22 |
| Foot-only peak miss | 352.523 Nm | 284.406 Nm |
| Hand-supported peak miss | 63.101 Nm | 0.000 Nm |
| Minimum hand share at tick 54 | 97.95% | 99.02% |
| Shorter hand clearance at tick 54, idle | 47.74 mm | 1.94 mm |

At tick 55 the original fixed target was beyond arm reach by
23.70 mm. Moving the displayed wrist forward by 100 mm still left
40.68 mm separation on the shorter skin at tick 54. Fit the release
clock and angular rates offline on the same initial pose. A first
candidate reached 41 samples but its static mean miss over ticks
49–84 was 175.2 mm, above the 175 mm limit. The retained curve
measured 174.9 mm. Mean rigid miss in that interval worsened from
186.8 to 188.4 mm. The peak minimum hand force stayed at 1525.5 N.

The lower bound at tick 53 is 92.77%. At 54 the two skins come
within 2.15 mm of the road on the idle pose, yet the lowest
palm-owned vertices are 60.17 and 59.47 mm above it. Fingertip
contact is insufficient evidence of a realistic push. Over both
bodies, three gait clips and the rounded replay, hand minima during
the plant stayed within −3.51 to +4.70 mm. The short body's largest
arm step increased from 59.82 to 85.35 mm. The fit adds five ramp
evaluations on eleven server poses and one world-space turn for
each affected clavicle on the client. No independent body or
force measurements were used to validate the fitted rates.

### Island motor

Run the Node commands in [the car comparison](#continuous-car-in-web-audio).
The optional native file must contain all four cases, including
the wall scrape. A saved four-case reference on 2026-12-18
matched the generic car to 4.47e-8 over 16,384 scalar samples.
The local trial adds a flat deck and the actual island controller.
It uses the shipped processor and WebAssembly module with software
clocks and no output device. For the right channel over 3,072
frames at 3.43 m, sums of squared samples were 1.621 dry and 1.729
wet at 5 m/s, and 0.157 at dry idle. Night presets reproduced
their respective road surfaces. The parked and stopped outputs
were silent. The voice budget check still admitted 32 voices,
including one car, before and after reset.

Run `check-photo-walk.mjs MANIFEST OUTPUT_DIRECTORY personnage son`
in the route directory. The muted browser checks the initial
opt-in state, activates the two graphs and records worklet commands
while walking. On the combined pin 251 car commands included 53
at idle and one separate stop followed arrival. While the car
waited, listener range fell by 7.64 m and right offset varied by
0.014 m. The trip reached all three photos. This batched replay
checks control placement and order. The Node check measures
samples independently of the browser frame clock. Neither checks
real speaker playback or subjective realism.
