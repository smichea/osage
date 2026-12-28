<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# 34 — Stable particle variation under presentation changes

## Observation

28 December 2026. R9. The [T2 group comparison](28-spatial-batches.md)
produced different plumes behind vehicles at frame 300 even
between two runs of the original grouping. The race and camera
digests match. The [earlier shader study](24-ground-programs.md)
also found small discrepancies on this one frame. Separate
the two problems. A change to particle locations has different
causes and consequences from a change of one colour code.

The engine need is to keep visible variation stable across
machines and preparations of the same view. A different
creation order of render entities, an optional effect or a
different local particle budget should not give the remaining
emitters different jets. Investigate this in the existing
Kart consumer. The vehicle simulation, ground, inputs and
race order must be untouched.

## References and controls before implementation

- [Bevy's query contract](https://docs.rs/bevy/0.20.1/bevy/ecs/system/struct.Query.html)
  does not specify iteration order. A fixed sequence of values
  can be assigned to different entities in two valid orders.
  The current [pool](../knowledge/algorithms/particle-pool.md)
  uses one counter for every source and effect, with some
  samples taken only when capacity remains. Sorting by stable
  emitter identity is a useful control for equal populations.
- [Salmon et al., Parallel Random Numbers](https://www.thesalmons.org/john/random123/papers/random123sc11.pdf)
  describe keyed counter-based streams. A stable key for each
  source and address for each sample avoids dependence on
  traversal or how far another source has advanced.
- [Osage lineage](../knowledge/algorithms/addressed-geometry.md)
  already derives a visual choice from a seed, a domain and a
  slot. Evaluate reuse of that primitive with a logical emission
  number, event family, location on the emitter and sample
  index. A successful alternative must work independently of
  Bevy entity allocation. Keep all identifiers supplied by the
  calling world. This is a visual mechanism.

## Diagnostic protocol

Trace source order, step duration, positions, active effects,
counter positions and pool occupancy in isolated local builds.
Use the same grid at a fixed time step. Compare the ordinary
order and a controlled permutation of presentation traversal.
Compare longer waits before the first step. Check which of
those changes can reproduce the observed variation. Measure
visually on the local integrated GPU, off screen. Keep the
original all-assets benchmark as the time reference. Trace
logging and short runs are unsuitable for frame-rate claims.

Before changing the shared path require a reproducer. Compare
against sorted traversal and the original sequence. Seek zero
changed samples for the same emission addresses across changes
of order, a missing sibling or discarded requests. Measure the
cost of any extra work and report when different active effects,
capacity, blend order or sampling cadence still change pixels.
No inference about the original run's internal state can rely
on matching a final race hash alone.

## Controlled reproduction

Use an isolated build of the pre-grouping arm and the T2
off-screen renderer at 1632×918 on Iris Xe. Request the five
pictures at 298 to 302 in a 330-frame film run. Use the same
six bench slots, original positions and camera. Log step
durations, traversal, pose bits, the shared counter on entry,
remaining capacity and all the position, velocity, lifetime,
size, growth and gravity bits for launches at steps 290 to
304. The bench assigns colours equal to grid slots. This makes
them an unambiguous sorting key for this diagnostic. Live
players can have the same colour.

The observed order was 5, 0, 1, 2, 3, 4. A forced wait from
three to six draws left all 362 step records, 2,172 poses and
counter positions, and 252 launches unchanged. The largest
channel difference on frame 300 was three codes. Ordering
the same poses by grid slot left the race, camera, every
pose and all 362 step records unchanged. It changed 536
counter positions on entry and every one of the 252 launch
records. There were at least 863 unassigned entries left in
the pool throughout. The original and sorted pictures at
frame 300 differ at 403,814 pixels. Of these 290,347 differ
by more than one code. The RGB RMS difference is 12.620
codes.

The original order is within 0.025 RMS of the first control
picture from D-1281. The sorted order is within 0.021 of the
last control picture, which looked very different. Changing
only the traversal reproduces both patterns closely. This
does not recover the traversal of an uninstrumented run.

## Implementation to check

Provide an emitter identifier in the shared renderer. Use
the existing lineage primitive to derive choices from the
full source identifier, logical step, effect family, stable
outlet, particle number at that outlet and sample component.
Give spread and lifetime their own components. Preserve
addresses when a sibling effect is absent. Use the world
identifier in the live consumer, and the known slot on the
fixed grid. Advance the example's effect step only on a
positive duration. Changes to time integration, camera,
capacity policy and blend sorting remain separate matters.

### Isolated sample check

Replay the observed counts for the fifteen recorded steps.
All 252 events are boost flames or exhaust smoke. Each has
two stable outlets and uses three draws for direction and
one for lifetime. Take the first counter of each step from
the observation. Reverse the traversal, suppress the right
outlet, or suppress source 1. Do this independently at each
step so that a missing draw in one step cannot affect the
next step in the counter controls. Count changes to any of
the four sampled values, including their bit patterns.

| Method | Reversed, 252 | Left only, 126 | Omit source, 206 | CPU ns per particle | CPU ns per step |
|---|---:|---:|---:|---:|---:|
| Shared counter | 228 | 103 | 114 | 17.25 | 290 |
| Sort six slots, same counter | 0 | 103 | 160 | 17.76 | 298 |
| Address each particle | 0 | 0 | 0 | 54.77 | 920 |

Measure one warm-up and eighteen rotations of 4,000 repeats
in native release code, using thread CPU time. Each iteration
walks the six sources, fills a fixed record per address and
returns the records to a black box. The extra cost is about
0.63 microseconds per step on this input. These figures
exclude launch, integration, extraction, rendering and
composition. Sorting alone suffices when every run has
exactly the same population and effects. Removing even one
optional outlet makes that control unsuitable for lower
presentation budgets.

## Rendered comparison

Use the same isolated consumer and diagnostics, first with
the old stream, then with the shared sampler and its new
call sites. In both builds compare slot order 0,1,2,3,4,5
with the reverse of the observed traversal, 4,3,2,1,0,5.
This differs from reversing the sorted order in the isolated
sample check. Keep the 330 requested frames including 120
warm-up frames, the same wind-down and five captures. Run
a second sorted pass unchanged. Also
use the original traversal with three additional loading
frames. Separately suppress the second outlet and all
requests from source 1 with the new sampler.

All six new runs have race digest `5a354ef7f968ed66` and
camera digest `9afc427655e0d495`. All 2,172 pose records
agree. Match each launch within the observed fifteen steps
by step, grid slot and ordinal within that slot. Removing
the second outlet only drops a suffix of each burst here.
No run exhausts the pool.

| Change from sorted | Common launches | Changed launches | Different pixels at 300 | Above one code | RGB RMS |
|---|---:|---:|---:|---:|---:|
| Permutation, old stream | 252 | 184 | 272,385 | 202,751 | 9.43956 |
| Permutation, new | 252 | 0 | 3,328 | 42 | 0.03252 |
| Same traversal repeated, new | 252 | 0 | 3 | 0 | 0.00082 |
| Original traversal and longer wait, new | 252 | 0 | 3 | 0 | 0.00082 |
| Left outlet only, new | 126 | 0 | 621,231 | 206,164 | 11.45853 |
| Omit source 1, new | 206 | 0 | 289,040 | 65,709 | 10.72496 |

The previous permutation gave an RMS of 8.34 to 10.82
over frames 298–302. With the new sampler two captures
match exactly and the highest RMS is 0.04727. The unchanged
repeat also has residual variation, with a highest RMS of
0.02861 and up to 41 pixels above one code. The comparison
cannot assign all the remaining difference to any one
cause. In particular, identical launches need not take
the same slots or blend in the same order.

The final two rows deliberately show different amounts of
smoke and flame. The useful invariant is the launch data
of every retained particle. It does not imply identical
pictures under different budgets. The change also chooses
new samples relative to the old stream. Baselines containing
those effects need the same sampling scheme in both arms
before drawing conclusions about another rendering change.
