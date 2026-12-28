---
type: Algorithm
title: Sharing one keyframe interval across joint tracks
description: Sample one character at its own action time using a common keyframe grid across vector and rotation tracks.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/passer-pose.js
licence: MIT OR Apache-2.0
status: draft
tags: [animation, walking, interpolation]
sources:
  - id: district
    title: Osage district animation measurements
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md
generated: { by: "OpenAI/Codex", at: "2026-12-16T06:28:34Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A crowd can use the same clip at many different action times.
Within one skeleton the joint tracks often use identical key times.

# Idea

Share the interval search across the tracks of one clip.[^district]
Each character retains its own time and output.

# Method

Check that the time arrays match element by element and increase
strictly. Accept only linear three-component vectors and rotations
represented by four-component quaternions. Store the width and
output offset of each track. Find the first key strictly after the
requested time by binary search. Clamp both endpoints at the clip
boundaries. Divide elapsed time since the left key by the interval
duration, using zero for coincident endpoints. Linearly interpolate
vectors and use spherical interpolation for rotations. Write the
components in track order to a caller-owned buffer.

For direct playback group the three tracks by bone at binding time,
independent of input track order. Use the same interval search and
write translation and scale straight to their vectors. Interpolate
rotation into four reusable doubles and call the quaternion setter
so its Euler angles stay synchronised. Mark the joint dirty once.
The flat sampler remains the comparison path.

# Invariants

Track data stays immutable. No cursor persists between calls.
Sampling a different character cannot change a previous buffer.

# Cost

For K keys and N tracks, preparation checks O(NK) timestamps.
Sampling costs O(log K + N) time with O(N) output storage.
Direct playback uses O(N) bindings and constant scratch space.

# Failure modes

Mismatched grids and unsupported tracks return no sampler. Use
the mixer for missing clips, partial or duplicate bindings and
additive blending. The optional joint player requires all three
channels on every bone. Start each incoming action at its own
phase, integrate scaled time and wrap at the clip duration. The
district scheduler accounts for deferred time and speed changes.

# Alternatives

Independent track interpolants support different grids and cache
their last interval. Reusing an entire pose requires equal phases
and compatible skeletons.

# Oracle

Run the [district rig replay](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-passer-detail.mjs)
with the local Grenelle manifest. Compare every component to the
Three.js track interpolants at keys, inside each interval and
outside both ends, in both traversal directions. Check looping,
joint transforms, clocks and skinning matrices against mixer
playback. Use `--time-joints` for the application benchmark.
Use `--time-crowd network-trace.json INDEX` for a recorded group
of shared evaluations. Compare clocks and components exactly,
including after each alternating batch. Separate sampler and
write timings use different workloads and need not add up.
The advancing write replay precomputes the same 128 poses for
vectors, joint rotations and independent quaternions with and
without Euler conversion. Compare each rotation component with
the preceding pose using exact equality including signed zero.
Check Euler angles after every batch.

# Reuse

Prepare once per immutable clip. Use a separate output buffer per
concurrent consumer. The walker can opt in with `walker-poses=shared`.

[^district]: [Walking draw measurements](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#exact-pose-matches-in-one-draw) motivate retaining each actor's exact phase.
