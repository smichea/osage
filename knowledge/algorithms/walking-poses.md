---
type: Algorithm
title: Walking poses from public transforms
description: Interpolate accepted remote roots and advance the animation cycle from confirmed travel across skipped draws.
resource: https://github.com/smichea/osage/blob/main/packages/sdk-ts/src/walking-poses.ts
licence: MIT OR Apache-2.0
status: draft
tags: [networking, animation, rendering, browser]
sources:
  - id: fiedler
    title: Snapshot interpolation
    resource: https://gafferongames.com/post/snapshot_interpolation/
  - id: mirror
    title: Mirror snapshot interpolation
    resource: https://mirror-networking.gitbook.io/docs/manual/components/network-transform/snapshot-interpolation
  - id: feet
    title: Regional footfall playback comparison
    resource: https://github.com/smichea/osage/blob/main/knowledge/algorithms/replicated-footfalls.md#rendering-between-updates
generated: { by: "OpenAI/Codex", at: "2026-12-20T20:54:03Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->


# Problem

A browser can draw a frame twice between two public updates or skip
several updates on a slow client. Integrating a walk from draw times
moves stationary actors. Measuring only the chord between displayed
positions loses the distance around a turn. A global latest packet
tick can also belong to a different person.

# Idea

Use a short buffer of accepted transforms per entity[^fiedler] on one
presentation clock. Advance cycle time from confirmed horizontal
travel[^feet] before any [frame replacement](latest-frame.md).
Sample position, yaw and gait together. Send complete visual poses
to the [walking renderer](skin-crowd.md).

# Method

`World.transformTick` identifies the bytes currently in the public
replica. A snapshot can retain a newer State value and its own tick.
A complete negotiated mirror uses its embedded tick. An untimed
reliable Transform removes timing even if State still has a rejection
floor. An unrelated component cannot advance this clock.

For each selected upright actor keep the last D + 2 samples, for a
chosen delay D from zero to 32 ticks. Discard out-of-scope, untimed
and malformed poses. Recalculate a same-tick endpoint from its
predecessor. Add horizontal metres divided by metres per walk cycle.
A long interval or a segment faster than the caller's limit starts
a new path at the new position with the previous phase. No distance
is invented across the break. A new admission after leaving begins
at the caller's initial phase.

Use a shared timeline[^mirror] for all tracks. For a newer tick,
advance the previous arrival estimate by the difference in ticks at
the region rate. Clamp that prediction between the observed arrival
minus D periods and the arrival itself. At presentation, subtract
elapsed periods since that estimate from D and clamp to [0, D].
Subtract the remaining delay from the latest tick. Compute differences
as big integers before converting intervals to numbers. Interpolate
bracketing positions and unwrapped phase linearly and yaw on the
short arc. Hold an endpoint outside the retained range.

# Invariants

Only the SDK decides which bytes are admitted. The view cannot change
a tick, action, sound or a person's knowledge. Presentation never
advances past an accepted pose. Each returned snapshot owns its
values. Sampling frequency leaves all future samples unchanged.

# Cost

For N selected entities the buffer takes O(N(D + 2)) samples. An
accepted update may move O(D) entries in one short array. A draw
searches at most D + 2 entries per track and creates N poses. The
worker handoff in the [regional trial](../oracles/walking-crowd.md#regional-walkers-20-december-2026)
includes the cost of copying those poses.

# Failure modes

A gap after standing still can discard the first step. On an ordered
link a world can request [stationary refreshes](transform-refresh.md)
within the gap limit. A missed update can reopen the gap.
A longer delay hides more jitter and increases visual lag. Silence
freezes the last pose. A recovered path can jump. Sparse segments can
cut corners. Caller selection must exclude controlled actors, tilted
bodies, vehicles and other non-walkers. Poses supply upright placement,
without rescaling a model. Calibrate cycle length and forward direction
for each binding. The display has no synchronized footstep audio.

# Alternatives

Hold the latest pose with D = 0. Hermite interpolation needs velocity
or an estimate. A short projection may better suit a player with
time-critical audible contacts. It can overshoot an unannounced stop.

# Oracle

The SDK walking tests compare held poses and delays of two and three
ticks under jitter. They exercise skipped frames, same-tick changes,
scope turnover, wraparound, stationary refreshes and discontinuities.
The regional trial checks the actual submitted transform, sheet cell
or mesh blend, an independently computed stop phase, motion after
the stop and private mission commits. The [doorway comparison](loaded-doorways.md#oracle)
checks the space swept between draws when samples at turns are lost.

# Reuse

Create `WalkingPoses` with the welcome tick rate, delay, stride
calibration, maximum gap and speed, a selector and optional starting
phase. Feed `poses.observe(world, world.apply(packet), nowMs)` once
per packet. Use `poses.sample(nowMs)` on the same monotonic clock.
Start a fresh pair of World and WalkingPoses for each session.

[^fiedler]: [Snapshot interpolation](https://gafferongames.com/post/snapshot_interpolation/).
[^mirror]: [Mirror snapshot interpolation](https://mirror-networking.gitbook.io/docs/manual/components/network-transform/snapshot-interpolation).
[^feet]: [Regional footfall playback comparison](https://github.com/smichea/osage/blob/main/knowledge/algorithms/replicated-footfalls.md#rendering-between-updates).
