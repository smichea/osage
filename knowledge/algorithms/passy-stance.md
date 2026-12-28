---
type: Algorithm
title: Waiting stance at Passy
description: Blend stops and restarts and fit district shoes to the crossing ramps.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/passy-stance.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, animation, geometry]
sources:
  - id: legs
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/cygnes-legs.js
    title: Osage shoe sampling and two-link solve
generated: { by: "OpenAI/Codex", at: "2026-12-18T02:27:41Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A replicated foot origin can lie on the walk grid while a shoe
penetrates the rising pavement at the lowered kerb.

# Idea

Feed the actual paving height at each posed sole vertex into the
existing [stair solver](cygnes-legs.md)[^legs] through approach, stop and restart.

# Method

Restrict the root to the segment between targets 3 and 4 and a
65 cm lateral tolerance. Precompute the height gradient of each
candidate avenue triangle. Test horizontal barycentric coordinates
against the previous triangle first. On a miss, search the local
list. On crossing the 0.2 m/s movement threshold, save the previous
displayed joint positions and rotations before fitting the legs.
Blend those positions linearly and rotations by shortest-arc spherical
interpolation toward the new clip. Apply a cubic smoothstep weight
over 200 ms. A reversal starts from the intermediate pose. Keep the
two-link fit active so the higher shoe moves first during braking,
then the second shoe steps into the idle stance. The standing
allowance is 3 mm.

During braking, project both planned ball joints onto the lateral
axis through the pelvis. Take 55% of each signed distance, capped
at 45 mm per side. Initially favour the shoe scheduled to move last.
Crossfade to the other shoe with a cubic smoothstep from 135 to
255 ms. This anticipates the 240 ms contact switch to allow for the
65 ms shift filter. Ease the target to zero from 360 to 480 ms.
The [support check](../oracles/grenelle-route-geometry.md#passy-lateral-support)
measures the visible soles independently. A planned landing can
differ from actual contact.

Before each new sampler update, undo the leg corrections and then
restore the raw sampled joints. This matters when an animation mixer
skips channels whose authored values have stayed constant.

Centre a shared shadow instance on each shoe's samples within 4 cm
of the surface. The two planar columns of its instance transform
carry the receiver gradient. Keep the existing 35 m distance limit.

The [level recovery pivot](recovery-pivot.md) shares the local pose buffers. It saves the solved rotations for a one-way release into locomotion.

# Invariants

Keep the replicated root and heading. Skip controlled players,
physical recovery, active stair fits and skipped skeleton updates.
Reset on leaving the corridor, a draw gap above 120 ms or a root
jump above 350 mm.

# Cost

One list of nearby triangles per crossing. The first fit
prepares a shoe layout per template. Each vertex lookup costs one
triangle test on cache hits and a local linear scan otherwise.
Three local pose buffers per actor retain joint positions and rotations.
Two footprints share the district batch and its capacity.

# Failure modes

The lowered strip must be continuous and have one level per horizontal
point. A footprint can straddle two gradients. The idle speed test
can also hold a pose while network updates stall. A sparse display can skip the transition entirely.
Feet beyond the crossing are outside this correction.

# Alternatives

A running crossfade advances the old walk while the root is stopped.
A shared vertical shift cannot correct shoes on different elevations.
Per-vertex scene ray casts provide an independent test at higher cost.

# Oracle

[Passy waiting stance](../oracles/grenelle-route-geometry.md#passy-waiting-stance)
compares both models on the same poses and checks the live queue.

The [motion comparison](../oracles/grenelle-route-geometry.md#passy-stops-and-restarts) checks both joint samplers through the clip changes.

# Reuse

Revalidate target indices, strip width, mesh continuity and joint
names when moving the fit to another crossing.

[^legs]: [District leg solver](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/cygnes-legs.js).
