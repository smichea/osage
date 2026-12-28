---
type: Algorithm
title: Starting street patrols from a timetable
description: Recover the position and outgoing leg of an ideal out-and-back walk at a regional tick.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/passers/schedule.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, pedestrians, recovery]
sources:
  - id: live
    title: Paris live pedestrian steering
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/passers.rs
  - id: geometry
    title: Grenelle route geometry
    resource: https://github.com/smichea/osage/blob/main/knowledge/oracles/grenelle-route-geometry.md
generated: { by: "OpenAI/Codex", at: "2026-12-18T12:45:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A region may wake up millions of ticks after a patrol left its origin.
Running live steering [^live] for every missed tick requires the history
of everyone who occupied that street.

# Idea

Use the distance along a route [^geometry] as a periodic clock. Fold
the return leg back over the same corners.

# Method

Round each horizontal edge to micrometres and multiply by the tick
rate. Multiply the elapsed ticks by micrometres per second. Take the
remainder modulo twice the scaled route length in unsigned 128-bit
arithmetic. Scan to the outgoing segment, interpolate in the horizontal
plane and query the body's own ground grid.

For an authored body with a nonzero `dwell_ticks` pair, round the leg
duration up to a 60 Hz substep. Reduce twice the elapsed ticks modulo
two legs plus both waits in substeps. The intervals are outward travel,
the second stop, return travel and the first stop. During a stop use
the endpoint, incoming heading, outgoing goal and remaining substeps.
A live arrival within half a millimetre of the standing point starts
the full wait. Reserve the stationary disc as for a [signal stop](road-patrol-crossing.md)
and suppress the blocked-walker timer.

When an automatically timed walker reaches an endpoint, compare the
current phase to the expected arrival phase. For a mismatch record
the endpoint and elapsed time. The shared clock retains the first
or second half of a release. Host time uses whole 30 Hz ticks.
At recovery add the difference between the endpoint phase and its
recorded arrival time to the elapsed substeps, reducing modulo the
period. This also shifts later departures without adding the same
delay twice.

# Invariants

Reserve all valid initial positions first. In manifest order move each
reservation only when the new disc is supported and clears every other
reservation on the same floor. Keep the original goal on fallback.
An exact turn belongs to the outgoing leg. Apply a recovered wait
only when the corresponding endpoint is available.

# Cost

Two scans per sampled route, constant scratch space per sample and no
intermediate ticks. Large groups use [local reservations](resident-reservations.md)
with linear scratch space and quadratic worst-case time. Startup retains
the planned routes until placement.

# Failure modes

A blocked departure can leave someone behind schedule. Route changes
alter the period. Quantisation affects long-running phase. Elapsed ticks
come from the operator or the [resident roster](../modules/paris-residents.md)
clock. Without a [group checkpoint](../modules/resident-checkpoints.md)
delays remain unknown until the next timed endpoint. A new
route geometry can change the duration following an arrival.
Corner cutting can alter travel time. A variable step can overshoot
a stop by up to one update. A stop in a narrow lane can hold up traffic.

# Alternatives

Replay live steering for exact interactions when the journal permits.
A cumulative distance index would speed repeated queries on a fixed route.

# Oracle

Run `cargo test -p osage-world-paris --lib passers::schedule` for both
directions, a full period near the largest tick and occupied positions.
Run `cargo test -p osage-paris-server --test visit_region_ids cold_patrol`
to check subsequent return motion through the public SDK.
The `resident_stops` test compares twelve samples of the same walk
with and without process replacement during both waits. It also checks
that a second walker keeps moving. The `a_scheduled_stop` world test
puts another pedestrian across a ten-second stop. The `resident_detour`
test kills the process after a delayed arrival and checks the resumed
wait and the first return movement against the continuous run.

# Reuse

Use the same manifest, route grid and timetable epoch on every worker.
Keep the live avoidance system in control after the first placement.

[^live]: [Live steering](https://github.com/smichea/osage/blob/main/worlds/paris/world/src/passers.rs).
[^geometry]: [Grenelle distance phase](../oracles/grenelle-route-geometry.md).
