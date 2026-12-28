---
type: Algorithm
title: Walking detail under a moving camera
description: Choose a body representation per observer and adjust optional detail from completed frame times.
resource: https://github.com/smichea/osage/blob/main/packages/client-three/src/skin-crowd.ts
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [animation, rendering, browser, performance]
sources:
  - id: geopostors
    title: Geopostors, a real-time geometry and impostor crowd rendering system
    resource: https://ics-websites.science.uu.nl/docs/vakken/mcrws/papers_new/Dobbyn%20et%20al%20-%202005%20-%20Geopostors.pdf#page=3
  - id: three
    title: Three.js LOD
    resource: https://threejs.org/docs/pages/LOD.html
  - id: benefit
    title: Time-critical rendering and the adaptive display algorithm
    resource: https://www.cs.upc.edu/~pere/MasterSC/FunkhouserTimeCritical.pdf#page=6
  - id: monitor
    title: Drei performance monitor
    resource: https://raw.githubusercontent.com/pmndrs/drei/master/src/core/PerformanceMonitor.tsx
  - id: filament
    title: Filament frame timing
    resource: https://raw.githubusercontent.com/google/filament/main/filament/include/filament/Renderer.h
generated: { by: "OpenAI/Codex", at: "2026-12-20T18:59:29Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->


# Problem

A high number of actors can exhaust a frame budget even after batching
the geometry. A single distant pose view fails when the observer turns
or approaches the group. Keeping input responsive alone still leaves
a player watching a stale body.

# Idea

Switch between [skinned geometry](skin-instances.md) and
[animated views](skin-impostors.md) at a projected size[^geopostors].
Separate the decision to use geometry from the number of people who
receive the most expensive version. Keep both choices local to the
observer, with the original root, phase and identity at each update.

# Method

Use the union of key bounds to project a vertical segment at each
root in drawing-buffer pixels. A perspective observer can turn, move
and change field of view. If the segment reaches the near plane or
the elevation relative to its centre is too steep, choose geometry.
Otherwise switch to a mesh at the upper size threshold and leave it
below the lower threshold[^three]. Remember the previous choice by
actor ID. Remove absent IDs on the next successful submission.

For distant actors, rotate the upright plane toward the eye about Y.
Subtract that bearing from the root yaw and take the nearest cyclic
sector. Sample the nearest cyclic pose with captured surface depth.
When baking colour use vertical or ambient lights for rotational
consistency. [Capture surface properties](skin-lighting.md) instead
to evaluate changing scene lights in the current camera frame.

Before submission an optional [visibility test](skin-visibility.md)
can omit a whole actor for this observer. Keep the mesh threshold
for hidden actors but release any full mesh retention priority.

For visible geometry, rank optional upgrades by projected height. The increment
in triangle count is constant for one binding with one reduced mesh,
so a benefit ranking[^benefit] suffices. Grant a 10% retention margin
to an incumbent full mesh. Break exact ties by stable ID, with bigints
before numbers. A visible actor requesting detail always takes a
full mesh outside the optional quota. Both meshes evaluate identical clip time.

A client can provide a fixed quota or use `CrowdBudget`. Maintain a
neutral band[^monitor] and reserve time for other work[^filament].
Above 82% of the target duration, halve the optional full count that
was actually in use, rounding down. Below 62% for eight consecutive
completed jobs with unsatisfied demand, restore one slot. Reset the
streak on neutral, overspent or demand-limited frames. These constants
are local control choices. Measure them again for another workload.

Optionally pass [decreasing drawing scales](crowd-resolution.md) to
the budget controller. It can reduce the drawing resolution after
repeated slow frames with zero optional upgrades. While below the
highest scale, it restores resolution before optional upgrades.

# Invariants

Each supplied root is drawn once or counted as outside or occluded.
Without a visibility test all roots get a representation. Reject duplicate
IDs, invalid samples and capacity overflow before updating the batches.
Use an identity group transform. Keep the same bone order and inverse
binding for reduced geometry. The projection and timing inputs never
alter a decision, physical contact or network message.

# Cost

For N actors and M mesh candidates, placement alone takes O(N) work plus
O(M log M) when ranking is needed. Testing W optional walls can add
O(NW) work. The sets of retained IDs and the
instance arrays take O(N) storage. Capture the sheet once and release
its temporary geometry batches before building the persistent ones.
Budget the sheet and all retained pose textures together. The limit
excludes CPU copies, instance arrays, framebuffers outside this group,
driver overhead and delayed reclamation of deleted resources.

# Failure modes

A one-layer capture cannot reveal a hidden surface or fix perspective
within a silhouette. Only the surface capture follows changing light.
Fixed sectors and nearest phases can pop. A frame spike can lower
detail too far. Even at minimum resolution the coarsest path or a
large set of selected actors can exceed a device's capacity. Do not feed
animation callback gaps or submission-only time to this controller.

# Alternatives

Draw all meshes for unconstrained lighting or when the cost fits.
Choose only simplified geometry nearby to minimize local frame time.
A multi-view, multi-layer capture is another trade-off at higher
preparation and texture cost.

# Oracle

The [walking crowd](../oracles/walking-crowd.md) compares coverage,
occlusion and colour, tests identity, priority and the recovery window,
then measures 512 actors under a moving perspective observer during the
same private decision. Count the duration of a completed render separately
from page scheduling and the time to the first image.

# Reuse

Prepare `SkinCrowd` with the full parts, a clip, capacity and capture
settings. Supply reduced parts to enable optional upgrades. Add its
group to a scene with matching illumination for baked colour or use
`relight: true` and `lights: []` for scene lights. Submit the camera, buffer
dimensions, complete pose list, quota and optional visibility filter to
`present`. For a network session [prepare the empty batches](crowd-preload.md)
before the first frame and supply [sampled public poses](walking-poses.md).
Pass the returned counts and elapsed render time to `budget.observe`
once per completion. Use `budget.slots` and `budget.scale` on the next draw. Call
`dispose()` on the crowd before releasing original resources.

[^geopostors]: [Geopostors, a real-time geometry and impostor crowd rendering system](https://ics-websites.science.uu.nl/docs/vakken/mcrws/papers_new/Dobbyn%20et%20al%20-%202005%20-%20Geopostors.pdf#page=3).
[^three]: [Three.js LOD](https://threejs.org/docs/pages/LOD.html).
[^benefit]: [Time-critical rendering and the adaptive display algorithm](https://www.cs.upc.edu/~pere/MasterSC/FunkhouserTimeCritical.pdf#page=6).
[^monitor]: [Drei performance monitor](https://raw.githubusercontent.com/pmndrs/drei/master/src/core/PerformanceMonitor.tsx).
[^filament]: [Filament frame timing](https://raw.githubusercontent.com/google/filament/main/filament/include/filament/Renderer.h).
