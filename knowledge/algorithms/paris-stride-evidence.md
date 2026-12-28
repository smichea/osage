---
type: Algorithm
title: Consecutive unimpeded Paris steps
description: Distinguish an accepted reversal from a blocked input across grouped walking poses.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/walk_steps.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, audio, movement, replication]
sources:
  - id: grid
    title: Paris grid movement
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/walk.rs
  - id: pose
    title: Paris walking pose schema
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/proto/paris/v1/paris.proto
generated: { by: "OpenAI/Codex", at: "2026-12-20T04:32:32Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Three forward steps followed by three backward steps can end at
the original position. A client seeing only that endpoint cannot
distinguish the motion from a walker trapped between obstacles.
The [municipal gait](paris-city-footsteps.md) needs the distance
to count footsteps.

# Idea

Report the number of consecutive inputs ending at this pose for
which the [fixed regional simulation](../modules/paris-world.md)
reached the requested horizontal target. Keep the client's own
inputs local.

# Method

With `--visit-stride-evidence`, compute the unconstrained target
of the next queued command using the same normalized speed,
heading and timestep as Walk::step[^grid]. After the grid, street,
furniture and signal crossing checks, compare both horizontal
coordinates exactly. On success increment the count up to six.
Otherwise publish zero. On an idle tick preserve the count only
if the walker stayed still. Break continuity on external movement
or queue reconstruction. Publish the optional uint32 field
`unimpeded_steps` in the same WalkPose[^pose] as the applied number.

The browser checks that the suffix covers the full input group
before allowing a reversal. It checks the reconstructed endpoint
within 0.1 mm. An absent field retains the angular test. A present
but insufficient or invalid count forces the chord.

# Invariants

Only the applied sequence retires commands. The count supplies
presentation evidence to the same audience as the movement pose.
It does not disclose headings or change motion. The server option
requires a local spatial fixed visit without handoff or regional
tag history. The queue high-water mark is independent.

# Cost

Two additional protobuf bytes per updated pose, including when
the counter reads zero. Envelope lengths, datagram splits and
observer fanout are separate costs. Each authority stores one
optional position and a count. Computing an enabled target repeats
the direction calculation once per applied step.

# Failure modes

A clipped step breaks the suffix. In that case the chord can
undercount travel. The evidence says nothing about intermediate
elevation, support material, live sound latency or remote gait.

# Alternatives

The regional road gait publishes separate contact events with
its own timing. Five interior float32 XYZ positions would cost
60 coordinate bytes per six-step window before framing.

# Oracle

Run `cargo test -p osage-world-paris fixed_suffix_breaks_at_wall_and_recovers_on_reversal`.
The test drives the fixed movement code through a blocked grid
cell and a reversal, checks encoded size, idle displacement and
recovery from an empty queue.

From `worlds/ville-paris` run
`python3 check-city-walker.py --stride-evidence SERVER INVENTORY MANIFEST`
using the D-706 inventory cdb1b1ab and manifest c531a951.
The local WebSocket probe consumes one pose per six commands,
20 groups walking and 20 running. On 240 applied steps it measured
zero return error, three walking and ten running strikes. Removing
the field on the same poses produced zero in both groups.

# Reuse

Build the Paris server and the SDK before starting the local probe.
Use a fresh region with a supported starting position and at least
20 cm of clear travel in front of it. Keep the six-command bound
in sync with the continuous municipal input window.

[^grid]: The unclipped displacement function serves both the grid and the count.
[^pose]: Field seven is optional and its absence preserves the legacy path.
